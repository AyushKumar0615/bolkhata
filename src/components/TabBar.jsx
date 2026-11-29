import { Mic, Book, Chart, Bell } from './icons.jsx'
import { t } from '../lib/i18n.js'

export default function TabBar ({ lang, tab, onTab, remindCount }) {
  const tabs = [
    { id: 'voice', Icon: Mic, label: t(lang, 'tabBol') },
    { id: 'customers', Icon: Book, label: t(lang, 'tabKhata') },
    { id: 'activity', Icon: Chart, label: 'Hisaab' },
    { id: 'reminders', Icon: Bell, label: t(lang, 'tabYaad'), badge: remindCount }
  ]

  return (
    <nav className="tabs" aria-label="Main">
      {tabs.map(({ id, Icon, label, badge }) => (
        <button
          key={id}
          className="tab"
          aria-current={tab === id ? 'page' : undefined}
          onClick={() => onTab(id)}
        >
          <Icon />
          {badge > 0 && <span className="tab-badge" aria-hidden="true">{badge > 9 ? '9+' : badge}</span>}
          <span className="tab-label">{label}</span>
        </button>
      ))}
    </nav>
  )
}
