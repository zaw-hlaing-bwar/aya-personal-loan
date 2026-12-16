/**
 * Core banking adapter over the AYAPay wallet database (collections customer, pocket, transaction).
 * Read-only: it only runs find/aggregate. Each AYAPay pocket becomes a WALLET account, so the
 * engine counts only its salary credits (see deriveFeatures). AYAPay holds no loan book, so
 * facilities are always empty.
 */
import mongoose from 'mongoose';
import { normalizeNrc } from '../../common/validate.js';
import type { CbsAccount, CbsAccountLookup, CbsCustomer, CbsTransaction, CoreBankingAdapter, TxnCategory } from './types.js';

type Doc = Record<string, any>;
type Db = mongoose.mongo.Db;

/** Months of transactions read per customer: the engine looks back 6 complete months. */
const HISTORY_MONTHS = 12;
/** Transaction states that moved money. Reversed, refunded, processing and failed ones did not (or not yet). */
const SETTLED = ['done', 'completed', 'paid'];
const TZ = 'Asia/Yangon';

/** "12/BAHANA(N)123456" → its parts; null when it is not an English-format NRC. */
export function splitNrc(nrc: string): { code: string; name: string; type: string; number: string } | null {
  const m = /^(\d{1,2})\/([A-Z]+)\(([A-Z]+)\)(\d+)$/.exec(normalizeNrc(nrc));
  return m ? { code: m[1], name: m[2], type: m[3], number: m[4] } : null;
}

/** AYAPay writes the two religious card types as THA (monk) and THI (nun); this system has one code, T. */
const CARD_TYPES: Record<string, string> = { THA: 'T', THI: 'T' };

/** AYAPay stores the NRC as { code, name: "BA HA NA", type, number } (some old records as a string). */
export function nrcOf(c: Doc): string | null {
  const n = c.nric;
  if (n && typeof n === 'object' && n.code != null && n.name && n.type && n.number) {
    const type = String(n.type).trim().toUpperCase();
    return `${String(n.code).trim()}/${String(n.name).replace(/\s+/g, '').toUpperCase()}(${CARD_TYPES[type] ?? type})${String(n.number).trim()}`;
  }
  return typeof n === 'string' && n.trim() ? normalizeNrc(n) : null;
}

/** Calendar day in Myanmar time, YYYY-MM-DD: month buckets must follow local month ends. */
export const yangonDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: TZ });

/**
 * Category from the AYAPay service name. Salary only for explicit payroll and pension disbursements:
 * a plain corporate transfer is not proof of salary.
 */
export function categorize(serviceName: string, direction: 'CR' | 'DR'): TxnCategory {
  const s = serviceName.toLowerCase();
  if (direction === 'CR') {
    if (/payroll|pension/.test(s)) return 'SALARY';
    if (/cash-?in/.test(s)) return 'CASH_DEPOSIT';
    return 'TRANSFER_IN';
  }
  if (/loan|repayment|bnpl/.test(s)) return 'LOAN_REPAYMENT';
  if (/cash-?out|atm/.test(s)) return 'CASH_WITHDRAWAL';
  if (/merchant|biller|topup|bill\b|payment/.test(s)) return 'BILL';
  return 'TRANSFER_OUT';
}

/** One customer's side of an AYAPay transaction, or null when the customer is not a party to it. */
export function toCbsTransaction(t: Doc, customerId: string): CbsTransaction | null {
  if (!(t.createdAt instanceof Date)) return null;
  const isReceiver = t.receiver?.id === customerId;
  const isSender = t.sender?.id === customerId;
  // A transfer to oneself moves nothing.
  if (isReceiver === isSender) return null;
  const direction = isReceiver ? 'CR' : 'DR';
  const amount = Number((isReceiver ? t.amountDetail?.receiverAmount : t.amountDetail?.senderAmount) ?? t.amount);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const name = String(t.name ?? '');
  return { date: yangonDay(t.createdAt), amount, direction, category: categorize(name, direction), description: name };
}

/**
 * Month-end balances for the months covered, worked back from the current balance:
 * the balance at the end of a month is today's balance less everything that moved after it.
 */
export function monthEndBalances(currentBalance: number, transactions: CbsTransaction[], months: string[]): { month: string; balance: number }[] {
  const net = new Map<string, number>();
  for (const t of transactions) {
    const m = t.date.slice(0, 7);
    net.set(m, (net.get(m) ?? 0) + (t.direction === 'CR' ? t.amount : -t.amount));
  }
  const out: { month: string; balance: number }[] = [];
  let balance = currentBalance;
  // Newest first: strip the current (incomplete) month and each later month's movements.
  const current = months[months.length - 1];
  balance -= net.get(current) ?? 0;
  for (let i = months.length - 2; i >= 0; i--) {
    out.unshift({ month: months[i], balance: Math.round(balance) });
    balance -= net.get(months[i]) ?? 0;
  }
  return out;
}

/** The last n calendar months including the current one, oldest first, as YYYY-MM in Myanmar time. */
function monthsBack(now: Date, n: number): string[] {
  const [y, m] = yangonDay(now).split('-').map(Number);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (n - 1 - i), 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  });
}

/** AYAPay township/province: { code, name } (or, on old records, a plain string). */
export function placeName(v: unknown): string {
  if (typeof v === 'string') return v.trim();
  return v && typeof v === 'object' && typeof (v as Doc).name === 'string' ? (v as Doc).name.trim() : '';
}

/** KYC details for the application form; blank ones are left out so they do not clear what the officer typed. */
export function kycOf(c: Doc): Pick<CbsCustomer, 'gender' | 'email' | 'address'> {
  const gender = c.gender === 'Male' ? 'M' : c.gender === 'Female' ? 'F' : undefined;
  const email = typeof c.email === 'string' && c.email.trim() ? c.email.trim() : undefined;
  const address = { line: typeof c.address === 'string' ? c.address.trim() : '', township: placeName(c.township), region: placeName(c.province) };
  return { gender, email, address: address.line || address.township || address.region ? address : undefined };
}

function pocketStatus(s: unknown): CbsAccount['status'] {
  if (s === 'active') return 'ACTIVE';
  if (s === 'closed') return 'CLOSED';
  return 'DORMANT';
}

export class AyaPayCoreBankingAdapter implements CoreBankingAdapter {
  /** AYAPay holds wallets and transactions only, no loans. */
  readonly hasLoanData = false;
  private db: Promise<Db> | null = null;

  constructor(
    private readonly url: string,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  private connect(): Promise<Db> {
    this.db ??= new mongoose.mongo.MongoClient(this.url, { readPreference: 'secondaryPreferred', serverSelectionTimeoutMS: 15000 })
      .connect()
      .then((c) => c.db())
      .catch((e) => {
        this.db = null;
        throw e;
      });
    return this.db;
  }

  /** Customers with this NRC. No index on nric, but the collection is small enough to scan. */
  private async customersByNrc(db: Db, nrc: string): Promise<Doc[]> {
    const parts = splitNrc(nrc);
    if (!parts) return [];
    const wanted = normalizeNrc(nrc);
    const candidates = await db
      .collection('customer')
      .find({ 'nric.number': parts.number, 'nric.code': { $in: [parts.code, Number(parts.code)] } })
      .toArray();
    return candidates.filter((c) => nrcOf(c) === wanted);
  }

  async findCustomerByNrc(nrc: string): Promise<CbsCustomer | null> {
    const db = await this.connect();
    const matches = await this.customersByNrc(db, nrc);
    // Prefer an active record when the NRC was registered more than once.
    const c = matches.find((x) => x.status === 'active') ?? matches[0];
    return c ? this.toCustomer(db, c) : null;
  }

  /** AYAPay stores the phone as 09… digits, indexed with status. */
  async findCustomerByPhone(phone: string): Promise<CbsCustomer | null> {
    const db = await this.connect();
    const matches = await db.collection('customer').find({ phone }).toArray();
    const c = matches.find((x) => x.status === 'active') ?? matches[0];
    return c ? this.toCustomer(db, c) : null;
  }

  /** The customer record with its pockets and the last HISTORY_MONTHS of settled transactions. */
  private async toCustomer(db: Db, c: Doc): Promise<CbsCustomer> {

    const id = String(c._id);
    const now = this.clock();
    const months = monthsBack(now, HISTORY_MONTHS + 1);
    const since = new Date(Date.UTC(Number(months[0].slice(0, 4)), Number(months[0].slice(5)) - 1, 1) - 6.5 * 3600 * 1000);

    const [pockets, txDocs] = await Promise.all([
      db.collection('pocket').find({ user: id, client: 'customer' }).toArray(),
      // Two queries, each on its index (receiver.id/sender.id + client + ...).
      Promise.all(
        (['receiver', 'sender'] as const).map((side) =>
          db
            .collection('transaction')
            .find({ [`${side}.id`]: id, [`${side}.client`]: 'customer', status: { $in: SETTLED }, createdAt: { $gte: since } })
            .project({ name: 1, amount: 1, amountDetail: 1, createdAt: 1, 'sender.id': 1, 'sender.pocket': 1, 'receiver.id': 1, 'receiver.pocket': 1 })
            .toArray(),
        ),
      ).then(([a, b]) => [...a, ...b]),
    ]);

    const accounts: CbsAccount[] = pockets.map((p, i) => {
      const pid = String(p._id);
      // Single-pocket customers (all of them today) get every transaction, also ones without a pocket id.
      const mine = txDocs.filter((t) => pockets.length === 1 || t.receiver?.pocket === pid || t.sender?.pocket === pid);
      const transactions = mine
        .map((t) => toCbsTransaction(t, id))
        .filter((t): t is CbsTransaction => t !== null)
        .sort((a, b) => a.date.localeCompare(b.date));
      const balance = Number(p.balance) || 0;
      return {
        accountNo: i === 0 ? String(c.phone) : pid,
        type: 'WALLET',
        status: pocketStatus(p.status),
        openedAt: yangonDay(p.createdAt instanceof Date ? p.createdAt : c.createdAt),
        currentBalance: balance,
        monthEndBalances: monthEndBalances(balance, transactions, months),
        transactions,
      };
    });

    const since0 = c.regAt instanceof Date ? c.regAt : c.createdAt;
    return {
      customerId: String(c.code || id),
      fullName: String(c.name ?? ''),
      nrc: nrcOf(c) ?? '',
      dateOfBirth: c.birth instanceof Date ? yangonDay(c.birth) : '',
      phone: String(c.phone ?? ''),
      ...kycOf(c),
      customerSince: since0 instanceof Date ? yangonDay(since0) : yangonDay(now),
      // AYAPay records no payroll agreement or employer code.
      accounts,
      facilities: [],
    };
  }

  /** A wallet is addressed by the customer's phone number (or a pocket id). */
  async findAccount(accountNo: string): Promise<CbsAccountLookup | null> {
    const db = await this.connect();
    const no = accountNo.trim();
    let pocket: Doc | null = null;
    let customer: Doc | null = null;
    if (/^[0-9a-f]{24}$/i.test(no)) {
      pocket = await db.collection('pocket').findOne({ _id: new mongoose.mongo.ObjectId(no), client: 'customer' });
      if (pocket) customer = await db.collection('customer').findOne({ _id: new mongoose.mongo.ObjectId(String(pocket.user)) });
    } else {
      const holders = await db.collection('customer').find({ phone: no }).toArray();
      customer = holders.find((x) => x.status === 'active') ?? holders[0] ?? null;
      if (customer) pocket = await db.collection('pocket').findOne({ user: String(customer._id), client: 'customer', isDefault: true });
    }
    if (!customer || !pocket) return null;
    return {
      accountNo: no,
      type: 'WALLET',
      status: pocketStatus(pocket.status),
      customerId: String(customer.code || customer._id),
      holderName: String(customer.name ?? ''),
      holderNrc: nrcOf(customer) ?? '',
    };
  }
}
