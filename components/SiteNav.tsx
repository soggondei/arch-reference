import Link from 'next/link';
import { siteGroups, tabHref, tabLabels, type SiteTab } from '@/lib/site-navigation';
import styles from './SiteNav.module.css';

interface Props {
  tab: SiteTab;
  counts: Partial<Record<SiteTab, number>>;
}

export default function SiteNav({ tab, counts }: Props) {
  const current = siteGroups.find(group => group.tabs.some(key => key === tab))!;
  return (
    <header className={styles.header}>
      <div className={styles.inner}>
        <nav aria-label="주 메뉴" className={styles.primary}>
          {siteGroups.map(group => (
            <Link key={group.label} href={tabHref(group.tabs[0])}
              aria-current={group === current ? 'location' : undefined}>
              {group.tabs[0] === 'office' && <span aria-hidden className={styles.wordmark}>LV LAB</span>}
              <span>{group.label}</span>
            </Link>
          ))}
        </nav>
        <nav aria-label={current.label + ' 메뉴'} className={styles.secondary}>
          {current.tabs.map(key => (
            <Link key={key} href={tabHref(key)} aria-current={tab === key ? 'page' : undefined}>
              {tabLabels[key]}
              {!!counts[key] && <span className={styles.count}>{counts[key]}</span>}
            </Link>
          ))}
          {current.routes.map(([href, label]) => (
            <Link key={href} href={href} prefetch={false}>{label}</Link>
          ))}
          {tab === 'office' && (
            <details className={styles.ios}>
              <summary>홈 화면에 추가</summary>
              <p>Safari 하단의 공유 버튼을 누르고 ‘홈 화면에 추가’를 선택하세요.</p>
            </details>
          )}
        </nav>
      </div>
    </header>
  );
}
