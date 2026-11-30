import { Home, Book, Chart, Bell, Mic, Settings as SettingsIcon } from './icons.jsx'
import { t } from '../lib/i18n.js'

/**
 * One source of truth for navigation, rendered two ways:
 *   phone   — bottom bar with the microphone raised in the centre
 *   desktop — sidebar, with the mic as a full-width primary action
 *
 * The mic sits in the middle of the bottom bar because it is the thing the
 * owner reaches for most, and the centre is where a thumb naturally lands.
 */
export function navItems (lang) {
  return [
    { id: 'dashboard', Icon: Home, label: t(lang, 'tabHome') },
    { id: 'customers', Icon: Book, label: t(lang, 'tabKhata') },
    { id: 'activity', Icon: Chart, label: t(lang, 'tabHisaab') },
    { id: 'reminders', Icon: Bell, label: t(lang, 'tabYaad') }
  ]
}

export function BottomNav ({ lang, view, onView, remindCount, listening }) {
  const items = navItems(lang)
  const left = items.slice(0, 2)
  const right = items.slice(2)

  const Tab = ({ id, Icon, label, badge }) => (
    <button
      className="tab"
      data-nav={id}
      aria-current={view === id ? 'page' : undefined}
      aria-label={label}
      onClick={() => onView(id)}
    >
      <Icon />
      {badge > 0 && <span className="tab-badge" aria-hidden="true">{badge > 9 ? '9+' : badge}</span>}
      <span className="tab-label">{label}</span>
    </button>
  )

  return (
    <nav className="tabs" aria-label="Main">
      {left.map((it) => <Tab key={it.id} {...it} />)}

      <div className="tab-mic">
        <button
          className="tab-mic-btn"
          data-nav="voice"
          data-live={listening ? 'true' : 'false'}
          aria-label="Voice"
          aria-current={view === 'voice' ? 'page' : undefined}
          onClick={() => onView('voice')}
        >
          <Mic />
        </button>
        <span className="tab-mic-label">{t(lang, 'tabBol')}</span>
      </div>

      {right.map((it) => (
        <Tab key={it.id} {...it} badge={it.id === 'reminders' ? remindCount : 0} />
      ))}
    </nav>
  )
}

export function Sidebar ({ lang, view, onView, remindCount, shop }) {
  const items = navItems(lang)

  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <div className="brand-mark" aria-hidden="true">बो</div>
        <div style={{ minWidth: 0 }}>
          <div className="brand-name">{shop?.name}</div>
          <div className="brand-sub">बोलखाता</div>
        </div>
      </div>

      {items.map(({ id, Icon, label }) => (
        <button
          key={id}
          className="side-link"
          data-nav={id}
          aria-current={view === id ? 'page' : undefined}
          onClick={() => onView(id)}
        >
          <Icon />
          {label}
          {id === 'reminders' && remindCount > 0 && (
            <span className="side-badge">{remindCount}</span>
          )}
        </button>
      ))}

      <button
        className="side-mic"
        data-nav="voice"
        aria-current={view === 'voice' ? 'page' : undefined}
        onClick={() => onView('voice')}
      >
        <Mic /> {t(lang, 'tabBol')}
      </button>

      <div className="side-foot">
        <button
          className="side-link"
          data-nav="settings"
          aria-current={view === 'settings' ? 'page' : undefined}
          onClick={() => onView('settings')}
        >
          <SettingsIcon /> {t(lang, 'titleSettings')}
        </button>
      </div>
    </aside>
  )
}
