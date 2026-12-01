import type { Theme } from '../lib/types'

/** The platform default theme, as the API returns it for a restaurant without branding. */
export const DEFAULT_THEME: Theme = {
  primary_color: '#6d28d9',
  on_primary_color: '#ffffff',
  secondary_color: '#4c1d95',
  accent_color: '#6d28d9',
  background_color: '#f7f6fb',
  text_color: '#1e1b3a',
  font_family: 'Plus Jakarta Sans',
  welcome_message: null,
  logo_url: null,
  favicon_url: null,
}
