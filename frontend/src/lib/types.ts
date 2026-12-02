// Mirrors the FastAPI response schemas (backend/app/schemas).

export type StaffRole = 'OWNER' | 'QUEUE_MANAGER' | 'WAITER'
export type Dashboard = 'queue-manager' | 'waiter'
export type TableStatus = 'AVAILABLE' | 'OCCUPIED'
export type QueueStatus = 'WAITING' | 'ASSIGNED' | 'COMPLETED' | 'CANCELLED'
export type AllocationStatus = 'ACTIVE' | 'COMPLETED' | 'RELEASED'
export type AllocationType = 'AUTOMATIC' | 'MANUAL_OVERRIDE'
export type MessageStatus = 'PENDING' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED' | 'SKIPPED'
export type MessageType = 'MENU' | 'TABLE_READY'
export type DietaryType = 'VEG' | 'NON_VEG'
export type RegistrationSource = 'STAFF' | 'QR_SELF'

export interface Membership {
  restaurant_id: string
  restaurant_name: string
  restaurant_slug: string
  role: StaffRole
  dashboard: Dashboard
}

export interface Me {
  id: string
  email: string
  full_name: string
  memberships: Membership[]
}

export interface Customer {
  id: string
  full_name: string
  phone_e164: string
  whatsapp_consent: boolean
  whatsapp_consent_at: string | null
}

export interface MessageSummary {
  id: string
  message_type: MessageType
  status: MessageStatus
  last_error: string | null
}

export interface QueueEntry {
  id: string
  queue_number: string
  business_date: string
  party_size: number
  notes: string | null
  status: QueueStatus
  registration_source: RegistrationSource
  arrived_at: string
  assigned_at: string | null
  completed_at: string | null
  cancelled_at: string | null
  cancellation_reason: string | null
  customer: Customer
  allocation: { allocation_id: string; table_id: string; table_number: string; allocated_at: string } | null
  messages: MessageSummary[]
}

export interface QueueList {
  server_time: string
  items: QueueEntry[]
}

export interface CurrentParty {
  allocation_id: string
  queue_entry_id: string
  queue_number: string
  customer_name: string
  party_size: number
  allocated_at: string
  allocation_type: AllocationType
  /** Seconds occupied when the server built the response. */
  occupied_seconds: number
  /** Client-side anchor for the live timer: local epoch ms at which the session started. Set by useTables. */
  occupied_since_ms?: number
}

export interface DiningTable {
  id: string
  table_number: string
  capacity: number
  status: TableStatus
  current: CurrentParty | null
  updated_at: string
  can_undo_available: boolean
}

export interface MarkAvailableResult {
  table: DiningTable
  freed_queue_number: string | null
  new_allocation: CurrentParty | null
  message: string
}

export interface Allocation {
  id: string
  table_id: string
  table_number: string
  table_capacity: number
  queue_entry_id: string
  queue_number: string
  customer_name: string
  party_size: number
  status: AllocationStatus
  allocation_type: AllocationType
  allocated_at: string
  ended_at: string | null
  occupancy_duration_seconds: number | null
  end_reason: 'TABLE_FREED' | 'NO_SHOW' | 'REVERTED' | 'REASSIGNED' | null
  notification_status: MessageStatus | null
}

export interface MessageRecord {
  id: string
  message_type: MessageType
  status: MessageStatus
  to_phone: string
  customer_name: string
  queue_number: string | null
  attempt_count: number
  last_error: string | null
  created_at: string
  sent_at: string | null
  delivered_at: string | null
  read_at: string | null
  failed_at: string | null
}

export interface Overview {
  total_tables: number
  available_tables: number
  occupied_tables: number
  waiting_customers: number
  allocated_today: number
  registered_today: number
  failed_notifications: number
  recent_registrations: {
    id: string
    queue_number: string
    customer_name: string
    party_size: number
    status: QueueStatus
    arrived_at: string
  }[]
  recent_allocations: Allocation[]
  recent_messages: MessageRecord[]
}

export interface Analytics {
  days: number
  registered: number
  served: number
  cancelled: number
  no_shows: number
  avg_wait_minutes: number | null
  median_party_size: number | null
  daily: { date: string; registered: number; served: number; cancelled: number; avg_wait_minutes: number | null }[]
  by_hour: { hour: number; registrations: number }[]
  table_usage: { table_number: string; capacity: number; allocations: number }[]
}

export interface CustomerSummary extends Customer {
  visits: number
  completed_visits: number
  last_visit_at: string | null
}

export interface MenuItem {
  id: string
  category_id: string
  name: string
  description: string | null
  price: string
  image_url: string | null
  dietary_type: DietaryType | null
  is_available: boolean
  sort_order: number
}

export interface MenuCategory {
  id: string
  name: string
  description: string | null
  sort_order: number
  is_active: boolean
  items: MenuItem[]
}

export interface Menu {
  menu_url: string
  menu_published: boolean
  categories: MenuCategory[]
}

/** A restaurant's resolved look and feel (saved values with platform defaults filled in). */
export interface Theme {
  primary_color: string
  on_primary_color: string
  secondary_color: string
  accent_color: string
  background_color: string
  text_color: string
  font_family: string
  welcome_message: string | null
  logo_url: string | null
  favicon_url: string | null
}

/** Owner-editable branding; null = platform default. */
export interface BrandingInput {
  primary_color: string | null
  secondary_color: string | null
  accent_color: string | null
  background_color: string | null
  text_color: string | null
  font_family: string | null
  welcome_message: string | null
}

export interface BrandingSettings {
  theme: Theme
  saved: BrandingInput
  defaults: Theme
  font_choices: string[]
}

export interface PublicMenu {
  restaurant_name: string
  theme: Theme
  address: string | null
  currency: string
  intro: string | null
  categories: {
    name: string
    description: string | null
    items: { name: string; description: string | null; price: string; image_url: string | null; dietary_type: DietaryType | null }[]
  }[]
}

export interface Restaurant {
  id: string
  name: string
  slug: string
  address: string | null
  contact_phone: string | null
  timezone: string
  default_phone_region: string
  currency: string
  is_active: boolean
  menu_published: boolean
  menu_intro: string | null
}

export type WhatsAppConnectionStatus = 'CONNECTED' | 'TOKEN_INVALID' | 'DISCONNECTED'

/** The restaurant's own WhatsApp Business connection (never includes the access token). */
export interface WhatsAppConnection {
  status: WhatsAppConnectionStatus
  waba_id: string | null
  phone_number_id: string | null
  display_phone_number: string | null
  verified_name: string | null
  connected_at: string | null
  last_error: string | null
}

export interface WhatsAppConfig {
  is_enabled: boolean
  /** Development fallback override only — not shown in the UI */
  phone_number_id: string | null
  menu_template_name: string
  table_ready_template_name: string
  template_language: string
  server_credentials_configured: boolean
  webhook_configured: boolean
  connection: WhatsAppConnection
  sending_via: 'restaurant' | 'development_fallback' | null
  signup: { available: boolean; app_id: string | null; config_id: string | null; graph_api_version: string; missing: string[] }
}

export interface StaffMember {
  membership_id: string
  staff_id: string
  email: string
  full_name: string
  role: StaffRole
  is_active: boolean
}

export interface ActivityEntry {
  id: string
  action: string
  entity_type: string
  entity_id: string | null
  actor_name: string | null
  details: Record<string, unknown>
  created_at: string
}

export interface QrInfo {
  join_code: string
  join_url: string
  public_join_enabled: boolean
  join_code_updated_at: string
  restaurant_name: string
}

export interface PublicJoinInfo {
  restaurant_name: string
  theme: Theme
  accepting: boolean
  max_party_size: number
}

export interface PublicJoinResult {
  restaurant_name: string
  queue_number: string
  party_size: number
  status: QueueStatus
  table_number: string | null
  whatsapp_updates: boolean
}
