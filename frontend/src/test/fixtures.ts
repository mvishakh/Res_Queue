import type { Theme } from '../lib/types'

/** The platform default theme, as the API returns it for a restaurant without branding. */
export const DEFAULT_THEME: Theme = {
  primary_color: '#e76f51',
  on_primary_color: '#29243b',
  secondary_color: '#29243b',
  accent_color: '#e76f51',
  background_color: '#f5f0e7',
  text_color: '#29243b',
  font_family: 'Plus Jakarta Sans',
  welcome_message: null,
  logo_url: null,
  favicon_url: null,
}
