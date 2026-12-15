/** The core banking system in use: the built-in mock, or the AYAPay wallet database when CORE_BANKING=ayapay. */
import { env } from '../../config/env.js';
import { AyaPayCoreBankingAdapter } from './ayaPayCoreBanking.js';
import { coreBanking as mock } from './mockCoreBanking.js';
import type { CoreBankingAdapter } from './types.js';

export const coreBanking: CoreBankingAdapter = env.coreBanking === 'ayapay' ? new AyaPayCoreBankingAdapter(env.ayaMongoUrl!) : mock;
