import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { Alert, Card, Loading } from '../components/ui';

export function CoreBankingPage() {
  const list = useAsync(() => api.get<{ nrc: string; fullName: string; customerId: string; scenario: string }[]>('/core-banking/scenarios'), []);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Core banking (dummy data)</h1>
          <div className="muted">These customers exist in the mock core banking adapter. Any other NRC is treated as new-to-bank.</div>
        </div>
      </div>
      <Alert tone="warn">Dummy data for development and testing. Replace the mock adapter with the real core banking integration before go-live.</Alert>
      <Card>
        {list.loading ? <Loading /> : (
          <table>
            <thead><tr><th>NRC</th><th>Name</th><th>Customer ID</th><th>What it demonstrates</th></tr></thead>
            <tbody>
              {list.data?.map((c) => (
                <tr key={c.nrc}><td className="mono">{c.nrc}</td><td>{c.fullName}</td><td className="mono">{c.customerId}</td><td>{c.scenario}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
