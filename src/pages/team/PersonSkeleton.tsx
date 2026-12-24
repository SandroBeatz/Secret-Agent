import { Skeleton } from '../../components/Skeleton'

/** Список людей без данных: аватар, имя, строка под ним и метка статуса, как в person-card. */
export function PersonListSkeleton({ count }: { count: number }) {
  return (
    <ul className="person-list">
      {Array.from({ length: count }, (_, index) => (
        <li key={index}>
          <div className="person-card">
            <Skeleton shape="circle" width={40} />
            <span className="person-text">
              <strong>
                <Skeleton width={120} />
              </strong>
              <span className="muted">
                <Skeleton width={140} />
              </span>
            </span>
            <Skeleton shape="box" className="badge" width={64} />
          </div>
        </li>
      ))}
    </ul>
  )
}
