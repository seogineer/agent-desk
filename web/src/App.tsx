import { useCallback, useEffect, useState } from 'react';
import { fetchHealth, fetchJobs, type Health, type Job } from './api';
import { JobCard } from './JobCard';

export function App() {
  const [health, setHealth] = useState<Health | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const [nextHealth, nextJobs] = await Promise.all([fetchHealth(), fetchJobs()]);
      setHealth(nextHealth);
      setJobs(nextJobs);
      setError(null);
    } catch (cause) {
      setHealth(null);
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return (
    <main>
      <header className="top">
        <h1>Agent Desk</h1>
        {health ? (
          <span className={`badge badge-${health.mode}`}>
            {health.mode === 'qa' ? 'QA 실거래' : '로컬 시뮬레이션'}
          </span>
        ) : (
          <span className="badge">모드 확인 불가</span>
        )}
        <button type="button" onClick={() => void reload()}>
          새로고침
        </button>
      </header>
      {health?.mode === 'qa' && !health.hsp.livePaymentSupported && (
        <p className="error">HSP 결제 어댑터가 아직 없어 이 모드에서는 결제가 완료되지 않습니다.</p>
      )}
      {error && <p className="error">서버 연결 실패: {error}</p>}
      {!error && jobs.length === 0 && <p className="muted">작업이 없습니다.</p>}
      {jobs.map((job) => (
        <JobCard key={job.id} job={job} />
      ))}
    </main>
  );
}
