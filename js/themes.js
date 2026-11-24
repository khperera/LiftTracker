// Device-local appearance, applied before styles load to avoid a palette flash.
const APP_THEME_KEY = 'lifttracker_theme';
const APP_THEME_CATALOG = {
  forest: { name: 'Forest', detail: 'Earthy greens · lime', chrome: '#153e35', bg: '#0d1712', card: '#15231b', accent: '#c7f36b' },
  graphite: { name: 'Graphite', detail: 'Charcoal · soft gold', chrome: '#111317', bg: '#111317', card: '#1a1d23', accent: '#e5c879' },
  midnight: { name: 'Midnight blue', detail: 'Deep navy · ice blue', chrome: '#0b1220', bg: '#0b1220', card: '#121e32', accent: '#91b6ff' },
  neon: { name: 'Neon', detail: 'Electric cyan · violet glow', chrome: '#0b0c1b', bg: '#0b0c1b', card: '#15172c', accent: '#5ce8ef' },
  ember: { name: 'Ember', detail: 'Smoked bronze · hot coral', chrome: '#1b120f', bg: '#1b120f', card: '#2a1d17', accent: '#ffae7a' },
  porcelain: { name: 'Porcelain', detail: 'Clean white · cobalt ink', chrome: '#f3f5fa', bg: '#f3f5fa', card: '#ffffff', accent: '#3454d1' },
  orchid: { name: 'Orchid', detail: 'Velvet plum · petal pink', chrome: '#1b1024', bg: '#1b1024', card: '#2b1935', accent: '#f4afe0' },
};
const APP_THEMES = Object.keys(APP_THEME_CATALOG);
try {
  const saved = localStorage.getItem(APP_THEME_KEY);
  document.documentElement.dataset.theme = APP_THEMES.includes(saved) ? saved : 'forest';
} catch (_) {
  document.documentElement.dataset.theme = 'forest';
}
document.querySelector('meta[name="theme-color"]').content = APP_THEME_CATALOG[document.documentElement.dataset.theme].chrome;
