import type { ReactNode } from 'react';
import type { EvidenceTable, Job } from './api';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function Fields({ entries }: { entries: [string, ReactNode][] }) {
  return (
    <dl>
      {entries.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

function Evidence({ table }: { table: EvidenceTable }) {
  return (
    <>
      <p className="muted">{table.notice}</p>
      <table>
        <thead>
          <tr>
            <th>항목</th>
            <th>단위</th>
            {table.sources.map((source) => (
              <th key={source.id}>
                {source.title} ({source.version})
              </th>
            ))}
            <th>차이 (B−A, USD)</th>
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row) => (
            <tr key={row.item}>
              <td>{row.label}</td>
              <td>{row.unit}</td>
              <td title={row.a?.ref}>{row.a?.priceUsd ?? '—'}</td>
              <td title={row.b?.ref}>{row.b?.priceUsd ?? '—'}</td>
              <td>{row.deltaUsd ?? '대조 불가'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export function JobCard({ job }: { job: Job }) {
  // 진행 중·정산 완료 결제가 있으면 그것을 우선 보여주고,
  // 없으면 최신 견적과 그 견적의 마지막 시도를 보여준다.
  const latestQuote = job.quotes.at(-1);
  const attempt =
    job.payments.find((p) => p.status !== 'REJECTED' && p.status !== 'FAILED') ??
    job.payments.filter((p) => p.quoteId === latestQuote?.id).at(-1);
  const quote = attempt ? job.quotes.find((q) => q.id === attempt.quoteId) : latestQuote;

  return (
    <article className="card">
      <header>
        <h2>{job.title}</h2>
        <span className={`status status-${job.status}`}>{job.status}</span>
      </header>
      <p className="muted">
        {job.id} · {job.requester}
      </p>

      <Section title="견적">
        {quote ? (
          <Fields
            entries={[
              ['금액', `${quote.amount.display} ${quote.amount.currency}`],
              ['최소 단위', quote.amount.minorUnits],
              ['수취 지갑', quote.payTo],
              ['네트워크', `${quote.network} (${quote.chainId})`],
              ['만료', quote.expiresAt],
            ]}
          />
        ) : (
          <p className="muted">견적 없음</p>
        )}
      </Section>

      <Section title="예산 판정">
        {attempt ? (
          <>
            <p>{attempt.budget.approved ? '승인' : '거절'}</p>
            <ul>
              {attempt.budget.reasons.map((reason) => (
                <li key={reason.code}>
                  <code>{reason.code}</code> {reason.message}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="muted">판정 전</p>
        )}
      </Section>

      <Section title="서명 필드">
        {attempt?.authorization ? (
          <Fields
            entries={[
              ...Object.entries(attempt.authorization.typedData.message),
              ['signature', attempt.authorization.signature],
            ]}
          />
        ) : (
          <p className="muted">서명 대상 없음</p>
        )}
        {attempt && (
          <p>
            서명 {attempt.signCount}회 · 제출 {attempt.submitCount}회
          </p>
        )}
      </Section>

      <Section title="게이트웨이 상태">
        {attempt ? (
          <>
            <Fields
              entries={[
                ['구분', attempt.simulated ? '로컬 시뮬레이션' : 'QA 실거래'],
                ['상태', attempt.status],
                ['전이', attempt.transitions.map((t) => t.to).join(' → ')],
                ['cart_mandate_id', attempt.cartMandateId],
                ['flow_id', attempt.flowId],
                ['거래 해시', attempt.txHash],
              ]}
            />
            {attempt.error && <p className="error">{attempt.error}</p>}
            {attempt.explorerUrl ? (
              <a href={attempt.explorerUrl} target="_blank" rel="noreferrer">
                익스플로러에서 보기
              </a>
            ) : (
              <p className="muted">익스플로러 링크 없음</p>
            )}
          </>
        ) : (
          <p className="muted">결제 시도 없음</p>
        )}
      </Section>

      <Section title="결과물 (근거표)">
        {job.deliverable?.content ? (
          <Evidence table={job.deliverable.content} />
        ) : (
          <p className="muted">
            {job.deliverable ? '잠김: 정산 확인 후 공개' : '결과물 없음'}
          </p>
        )}
      </Section>
    </article>
  );
}
