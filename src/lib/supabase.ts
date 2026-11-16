import { createClient } from '@supabase/supabase-js'

type TimestampColumns = {
  created_at: string
  updated_at: string
}

export interface BlockedApplicationRule {
  id: string
  name: string
  executable: string
  enabled: boolean
  mode?: 'detect_only' | 'enforce_block'
}

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: TimestampColumns & { id: string; display_name: string }
        Insert: { id: string; display_name?: string; created_at?: string; updated_at?: string }
        Update: { id?: string; display_name?: string; created_at?: string; updated_at?: string }
        Relationships: []
      }
      user_settings: {
        Row: TimestampColumns & {
          user_id: string
          focus_duration_minutes: number
          short_break_minutes: number
          long_break_minutes: number
          onboarding_completed?: boolean
          onboarding_agreed_at?: string | null
          camera_consent_granted?: boolean
        }
        Insert: {
          user_id: string
          focus_duration_minutes?: number
          short_break_minutes?: number
          long_break_minutes?: number
          onboarding_completed?: boolean
          onboarding_agreed_at?: string | null
          camera_consent_granted?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          user_id?: string
          focus_duration_minutes?: number
          short_break_minutes?: number
          long_break_minutes?: number
          onboarding_completed?: boolean
          onboarding_agreed_at?: string | null
          camera_consent_granted?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      focus_sessions: {
        Row: {
          id: string
          user_id: string
          started_at: string
          ended_at: string | null
          status: 'in_progress' | 'completed' | 'abandoned'
          duration_seconds: number
          focused_seconds?: number
          distracted_seconds?: number
          not_detected_seconds?: number
          unavailable_seconds?: number
          interrupted_seconds?: number
          identity_alert_count?: number
          blocked_attempt_count?: number
          app_block_count?: number
          tamper_event_count?: number
          focus_percentage?: number | null
          star_rating?: number | null
          reward_claimed_at?: string | null
          policy_version?: number
          policy_hash?: string | null
          policy_snapshot?: Record<string, unknown> | null
          enforcement_mode?: 'browser_only' | 'detect_only' | 'strict_enforced'
          created_at: string
        }
        Insert: {
          id?: string
          user_id: string
          started_at: string
          ended_at?: string | null
          status?: 'in_progress' | 'completed' | 'abandoned'
          duration_seconds?: number
          focused_seconds?: number
          distracted_seconds?: number
          not_detected_seconds?: number
          unavailable_seconds?: number
          interrupted_seconds?: number
          identity_alert_count?: number
          blocked_attempt_count?: number
          app_block_count?: number
          tamper_event_count?: number
          focus_percentage?: number | null
          star_rating?: number | null
          reward_claimed_at?: string | null
          policy_version?: number
          policy_hash?: string | null
          policy_snapshot?: Record<string, unknown> | null
          enforcement_mode?: 'browser_only' | 'detect_only' | 'strict_enforced'
          created_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          started_at?: string
          ended_at?: string | null
          status?: 'in_progress' | 'completed' | 'abandoned'
          duration_seconds?: number
          focused_seconds?: number
          distracted_seconds?: number
          not_detected_seconds?: number
          unavailable_seconds?: number
          interrupted_seconds?: number
          identity_alert_count?: number
          blocked_attempt_count?: number
          app_block_count?: number
          tamper_event_count?: number
          focus_percentage?: number | null
          star_rating?: number | null
          reward_claimed_at?: string | null
          policy_version?: number
          policy_hash?: string | null
          policy_snapshot?: Record<string, unknown> | null
          enforcement_mode?: 'browser_only' | 'detect_only' | 'strict_enforced'
          created_at?: string
        }
        Relationships: []
      }
      coding_mode_settings: {
        Row: TimestampColumns & {
          user_id: string
          enabled: boolean
          permitted_sites: Array<{ id: string; domain: string; enabled: boolean }>
        }
        Insert: {
          user_id: string
          enabled?: boolean
          permitted_sites?: Array<{ id: string; domain: string; enabled: boolean }>
          created_at?: string
          updated_at?: string
        }
        Update: {
          user_id?: string
          enabled?: boolean
          permitted_sites?: Array<{ id: string; domain: string; enabled: boolean }>
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      distraction_blocker_settings: {
        Row: TimestampColumns & {
          user_id: string
          enabled: boolean
          categories: Array<{
            id: string
            label: string
            sites: Array<{ id: string; domain: string; enabled: boolean }>
          }>
          custom_sites: Array<{ id: string; domain: string; enabled: boolean }>
          blocked_applications?: BlockedApplicationRule[]
        }
        Insert: {
          user_id: string
          enabled?: boolean
          categories?: Array<{
            id: string
            label: string
            sites: Array<{ id: string; domain: string; enabled: boolean }>
          }>
          custom_sites?: Array<{ id: string; domain: string; enabled: boolean }>
          blocked_applications?: BlockedApplicationRule[]
          created_at?: string
          updated_at?: string
        }
        Update: {
          user_id?: string
          enabled?: boolean
          categories?: Array<{
            id: string
            label: string
            sites: Array<{ id: string; domain: string; enabled: boolean }>
          }>
          custom_sites?: Array<{ id: string; domain: string; enabled: boolean }>
          blocked_applications?: BlockedApplicationRule[]
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      focus_monitoring_events: {
        Row: {
          event_id: string
          user_id: string
          session_id: string
          seq_no: number
          event_type:
            | 'owner_verified'
            | 'looking_away'
            | 'no_face'
            | 'unknown_person'
            | 'camera_unavailable'
            | 'monitoring_interrupted'
            | 'monitoring_resumed'
          occurred_at: string
          policy_version: number
          source_component: 'mediapipe_camera' | 'dashboard_provider' | 'windows_service'
          confidence_score: number | null
          duration_ms: number
          metadata: Record<string, unknown>
          created_at: string
        }
        Insert: {
          event_id?: string
          user_id: string
          session_id: string
          seq_no: number
          event_type:
            | 'owner_verified'
            | 'looking_away'
            | 'no_face'
            | 'unknown_person'
            | 'camera_unavailable'
            | 'monitoring_interrupted'
            | 'monitoring_resumed'
          occurred_at?: string
          policy_version?: number
          source_component?: 'mediapipe_camera' | 'dashboard_provider' | 'windows_service'
          confidence_score?: number | null
          duration_ms?: number
          metadata?: Record<string, unknown>
          created_at?: string
        }
        Update: Record<string, never>
        Relationships: []
      }
      focus_block_events: {
        Row: {
          event_id: string
          user_id: string
          session_id: string
          seq_no: number
          event_type:
            | 'website_blocked'
            | 'website_allowed_audit'
            | 'application_detected'
            | 'application_blocked'
            | 'application_graceful_close'
          target_type: 'website' | 'application'
          target_identifier: string
          executable_path: string | null
          process_id: number | null
          enforcement_action:
            | 'blocked_dnr'
            | 'blocked_browser_policy'
            | 'blocked_hosts'
            | 'detected_only'
            | 'wm_close_sent'
            | 'terminated'
            | 'disallow_run_policy'
          occurred_at: string
          policy_version: number
          source_component: 'chrome_extension' | 'windows_service' | 'dashboard_provider'
          metadata: Record<string, unknown>
          created_at: string
        }
        Insert: {
          event_id?: string
          user_id: string
          session_id: string
          seq_no: number
          event_type:
            | 'website_blocked'
            | 'website_allowed_audit'
            | 'application_detected'
            | 'application_blocked'
            | 'application_graceful_close'
          target_type: 'website' | 'application'
          target_identifier: string
          executable_path?: string | null
          process_id?: number | null
          enforcement_action:
            | 'blocked_dnr'
            | 'blocked_browser_policy'
            | 'blocked_hosts'
            | 'detected_only'
            | 'wm_close_sent'
            | 'terminated'
            | 'disallow_run_policy'
          occurred_at?: string
          policy_version?: number
          source_component?: 'chrome_extension' | 'windows_service' | 'dashboard_provider'
          metadata?: Record<string, unknown>
          created_at?: string
        }
        Update: Record<string, never>
        Relationships: []
      }
      focus_agent_health: {
        Row: {
          event_id: string
          user_id: string
          session_id: string | null
          seq_no: number
          event_type:
            | 'service_heartbeat'
            | 'extension_heartbeat'
            | 'policy_locked'
            | 'policy_restored'
            | 'service_restarted'
          service_version: string
          extension_connected: boolean
          active_enforcement_layers: string[]
          monotonic_uptime_ms: number
          occurred_at: string
          policy_version: number
          source_component: 'windows_service' | 'chrome_extension' | 'dashboard_provider'
          metadata: Record<string, unknown>
          created_at: string
        }
        Insert: {
          event_id?: string
          user_id: string
          session_id?: string | null
          seq_no: number
          event_type:
            | 'service_heartbeat'
            | 'extension_heartbeat'
            | 'policy_locked'
            | 'policy_restored'
            | 'service_restarted'
          service_version?: string
          extension_connected?: boolean
          active_enforcement_layers?: string[]
          monotonic_uptime_ms?: number
          occurred_at?: string
          policy_version?: number
          source_component?: 'windows_service' | 'chrome_extension' | 'dashboard_provider'
          metadata?: Record<string, unknown>
          created_at?: string
        }
        Update: Record<string, never>
        Relationships: []
      }
      focus_tamper_events: {
        Row: {
          event_id: string
          user_id: string
          session_id: string | null
          seq_no: number
          event_type:
            | 'policy_mutation_attempt'
            | 'extension_disconnected'
            | 'camera_stream_terminated'
            | 'dashboard_closed_during_session'
            | 'browser_policy_tampered'
            | 'hosts_file_tampered'
            | 'emergency_unlock_requested'
            | 'emergency_unlock_completed'
            | 'service_unexpected_restart'
          severity: 'info' | 'warning' | 'critical'
          description: string
          occurred_at: string
          policy_version: number
          source_component: 'windows_service' | 'chrome_extension' | 'dashboard_provider'
          metadata: Record<string, unknown>
          created_at: string
        }
        Insert: {
          event_id?: string
          user_id: string
          session_id?: string | null
          seq_no: number
          event_type:
            | 'policy_mutation_attempt'
            | 'extension_disconnected'
            | 'camera_stream_terminated'
            | 'dashboard_closed_during_session'
            | 'browser_policy_tampered'
            | 'hosts_file_tampered'
            | 'emergency_unlock_requested'
            | 'emergency_unlock_completed'
            | 'service_unexpected_restart'
          severity?: 'info' | 'warning' | 'critical'
          description: string
          occurred_at?: string
          policy_version?: number
          source_component?: 'windows_service' | 'chrome_extension' | 'dashboard_provider'
          metadata?: Record<string, unknown>
          created_at?: string
        }
        Update: Record<string, never>
        Relationships: []
      }
      focus_session_summaries: {
        Row: {
          session_id: string
          user_id: string
          started_at: string
          ended_at: string
          status: 'completed' | 'abandoned'
          policy_version: number
          policy_hash: string
          policy_snapshot: Record<string, unknown>
          total_duration_seconds: number
          verified_focused_seconds: number
          looking_away_seconds: number
          no_face_seconds: number
          unknown_person_seconds: number
          camera_unavailable_seconds: number
          monitoring_interrupted_seconds: number
          website_block_count: number
          application_block_count: number
          tamper_event_count: number
          insufficient_monitoring_data: boolean
          focus_percentage: number | null
          star_rating: number | null
          enforcement_layers_used: string[]
          created_at: string
          updated_at: string
        }
        Insert: {
          session_id: string
          user_id: string
          started_at: string
          ended_at: string
          status: 'completed' | 'abandoned'
          policy_version?: number
          policy_hash: string
          policy_snapshot?: Record<string, unknown>
          total_duration_seconds?: number
          verified_focused_seconds?: number
          looking_away_seconds?: number
          no_face_seconds?: number
          unknown_person_seconds?: number
          camera_unavailable_seconds?: number
          monitoring_interrupted_seconds?: number
          website_block_count?: number
          application_block_count?: number
          tamper_event_count?: number
          insufficient_monitoring_data?: boolean
          focus_percentage?: number | null
          star_rating?: number | null
          enforcement_layers_used?: string[]
          created_at?: string
          updated_at?: string
        }
        Update: {
          ended_at?: string
          status?: 'completed' | 'abandoned'
          total_duration_seconds?: number
          verified_focused_seconds?: number
          looking_away_seconds?: number
          no_face_seconds?: number
          unknown_person_seconds?: number
          camera_unavailable_seconds?: number
          monitoring_interrupted_seconds?: number
          website_block_count?: number
          application_block_count?: number
          tamper_event_count?: number
          insufficient_monitoring_data?: boolean
          focus_percentage?: number | null
          star_rating?: number | null
          enforcement_layers_used?: string[]
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: Record<string, never>
    Functions: Record<string, never>
    Enums: Record<string, never>
    CompositeTypes: Record<string, never>
  }
}

export const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
export const supabaseKey =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseKey)

export const supabase = isSupabaseConfigured
  ? createClient<Database>(supabaseUrl, supabaseKey, {
      auth: {
        storage: typeof window !== 'undefined' ? window.localStorage : undefined,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
    })
  : null
