export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.2"
  }
  public: {
    Tables: {
      answers: {
        Row: {
          not_applicable: boolean
          note: string | null
          option_id: string | null
          question_id: string
          report_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          not_applicable?: boolean
          note?: string | null
          option_id?: string | null
          question_id: string
          report_id: string
          updated_at?: string
        }
        Update: {
          not_applicable?: boolean
          note?: string | null
          option_id?: string | null
          question_id?: string
          report_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "answers_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "answers_question_id_option_id_fkey"
            columns: ["question_id", "option_id"]
            isOneToOne: false
            referencedRelation: "question_options"
            referencedColumns: ["question_id", "id"]
          },
          {
            foreignKeyName: "answers_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "reports"
            referencedColumns: ["id"]
          },
        ]
      }
      assignment_requirements: {
        Row: {
          assignment_id: string
          id: string
          is_done: boolean
          position: number
          text: string
        }
        ComputedFields: never
        Insert: {
          assignment_id: string
          id?: string
          is_done?: boolean
          position: number
          text: string
        }
        Update: {
          assignment_id?: string
          id?: string
          is_done?: boolean
          position?: number
          text?: string
        }
        Relationships: [
          {
            foreignKeyName: "assignment_requirements_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
        ]
      }
      assignments: {
        Row: {
          agent_id: string | null
          archived: boolean
          check_limit: number
          created_at: string
          curator_id: string
          id: string
          late_until: string | null
          overdue_from: Database['public']['Enums']['assignment_status'] | null
          return_comment: string | null
          location_id: string
          period_id: string
          questionnaire_version_id: string
          reason: string | null
          status: Database["public"]["Enums"]["assignment_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          agent_id?: string | null
          archived?: boolean
          check_limit: number
          created_at?: string
          curator_id: string
          id?: string
          late_until?: string | null
          overdue_from?: Database['public']['Enums']['assignment_status'] | null
          return_comment?: string | null
          location_id: string
          period_id: string
          questionnaire_version_id: string
          reason?: string | null
          status?: Database["public"]["Enums"]["assignment_status"]
          updated_at?: string
        }
        Update: {
          agent_id?: string | null
          archived?: boolean
          check_limit?: number
          created_at?: string
          curator_id?: string
          id?: string
          late_until?: string | null
          overdue_from?: Database['public']['Enums']['assignment_status'] | null
          return_comment?: string | null
          location_id?: string
          period_id?: string
          questionnaire_version_id?: string
          reason?: string | null
          status?: Database["public"]["Enums"]["assignment_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "assignments_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignments_curator_id_fkey"
            columns: ["curator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignments_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignments_period_id_fkey"
            columns: ["period_id"]
            isOneToOne: false
            referencedRelation: "periods"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignments_questionnaire_version_id_fkey"
            columns: ["questionnaire_version_id"]
            isOneToOne: false
            referencedRelation: "questionnaire_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_log: {
        Row: {
          action: string
          actor_id: string | null
          comment: string | null
          created_at: string
          entity: string
          entity_id: string
          from_value: string | null
          id: number
          request_id: string | null
          to_value: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          comment?: string | null
          created_at?: string
          entity: string
          entity_id: string
          from_value?: string | null
          id?: never
          request_id?: string | null
          to_value?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          comment?: string | null
          created_at?: string
          entity?: string
          entity_id?: string
          from_value?: string | null
          id?: never
          request_id?: string | null
          to_value?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_log_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      brands: {
        Row: {
          check_limit: number
          created_at: string
          id: string
          logo_path: string | null
          name: string
          next_questionnaire_id: string | null
          previous_questionnaire_id: string | null
          questionnaire_changed_at: string | null
          questionnaire_id: string | null
          visit_requirements: string[]
        }
        ComputedFields: never
        Insert: {
          check_limit?: number
          created_at?: string
          id?: string
          logo_path?: string | null
          name: string
          next_questionnaire_id?: string | null
          previous_questionnaire_id?: string | null
          questionnaire_changed_at?: string | null
          questionnaire_id?: string | null
          visit_requirements?: string[]
        }
        Update: {
          check_limit?: number
          created_at?: string
          id?: string
          logo_path?: string | null
          name?: string
          next_questionnaire_id?: string | null
          previous_questionnaire_id?: string | null
          questionnaire_changed_at?: string | null
          questionnaire_id?: string | null
          visit_requirements?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "brands_next_questionnaire_id_fkey"
            columns: ["next_questionnaire_id"]
            isOneToOne: false
            referencedRelation: "questionnaires"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brands_questionnaire_id_fkey"
            columns: ["questionnaire_id"]
            isOneToOne: false
            referencedRelation: "questionnaires"
            referencedColumns: ["id"]
          },
        ]
      }
      categories: {
        Row: {
          code: string
          created_at: string
          description: string | null
          id: string
          is_active: boolean
          name: string
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          name: string
        }
        Update: {
          code?: string
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          name?: string
        }
        Relationships: []
      }
      cities: {
        Row: {
          created_at: string
          id: string
          name: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
        }
        Relationships: []
      }
      locations: {
        Row: {
          address: string
          brand_id: string
          check_limit: number | null
          city_id: string
          created_at: string
          curator_id: string | null
          id: string
          manager_email: string | null
          questionnaire_id: string | null
          status: Database["public"]["Enums"]["location_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address: string
          brand_id: string
          check_limit?: number | null
          city_id: string
          created_at?: string
          curator_id?: string | null
          id?: string
          manager_email?: string | null
          questionnaire_id?: string | null
          status?: Database["public"]["Enums"]["location_status"]
          updated_at?: string
        }
        Update: {
          address?: string
          brand_id?: string
          check_limit?: number | null
          city_id?: string
          created_at?: string
          curator_id?: string | null
          id?: string
          manager_email?: string | null
          questionnaire_id?: string | null
          status?: Database["public"]["Enums"]["location_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "locations_brand_id_fkey"
            columns: ["brand_id"]
            isOneToOne: false
            referencedRelation: "brands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "locations_city_id_fkey"
            columns: ["city_id"]
            isOneToOne: false
            referencedRelation: "cities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "locations_curator_id_fkey"
            columns: ["curator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "locations_questionnaire_id_fkey"
            columns: ["questionnaire_id"]
            isOneToOne: false
            referencedRelation: "questionnaires"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          created_at: string
          dedupe: string | null
          id: string
          payload: NonNullable<Json>
          read_at: string | null
          type: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          dedupe?: string | null
          id?: string
          payload?: NonNullable<Json>
          read_at?: string | null
          type: string
          user_id: string
        }
        Update: {
          created_at?: string
          dedupe?: string | null
          id?: string
          payload?: NonNullable<Json>
          read_at?: string | null
          type?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      payouts: {
        Row: {
          agent_id: string
          amount: number
          assignment_id: string
          created_at: string
          id: string
          received_at: string | null
          sent_at: string | null
          status: Database["public"]["Enums"]["payout_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          amount: number
          assignment_id: string
          created_at?: string
          id?: string
          received_at?: string | null
          sent_at?: string | null
          status?: Database["public"]["Enums"]["payout_status"]
          updated_at?: string
        }
        Update: {
          agent_id?: string
          amount?: number
          assignment_id?: string
          created_at?: string
          id?: string
          received_at?: string | null
          sent_at?: string | null
          status?: Database["public"]["Enums"]["payout_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payouts_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payouts_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: true
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
        ]
      }
      periods: {
        Row: {
          created_at: string
          deadline: string
          ends_on: string
          id: string
          plan_sent_at: string | null
          starts_on: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deadline: string
          ends_on: string
          id?: string
          plan_sent_at?: string | null
          starts_on: string
        }
        Update: {
          created_at?: string
          deadline?: string
          ends_on?: string
          id?: string
          plan_sent_at?: string | null
          starts_on?: string
        }
        Relationships: []
      }
      plan_items: {
        Row: {
          changed: boolean
          curator_id: string | null
          included: boolean
          location_id: string
          period_id: string
          requirements: string[] | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          changed?: boolean
          curator_id?: string | null
          included: boolean
          location_id: string
          period_id: string
          requirements?: string[] | null
          updated_at?: string
        }
        Update: {
          changed?: boolean
          curator_id?: string | null
          included?: boolean
          location_id?: string
          period_id?: string
          requirements?: string[] | null
          updated_at?: string
        }
        Relationships: []
      }
      permissions: {
        Row: {
          code: string
          description: string
        }
        ComputedFields: never
        Insert: {
          code: string
          description: string
        }
        Update: {
          code?: string
          description?: string
        }
        Relationships: []
      }
      photos: {
        Row: {
          created_at: string
          id: string
          question_id: string | null
          report_id: string
          storage_path: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          question_id?: string | null
          report_id: string
          storage_path: string
        }
        Update: {
          created_at?: string
          id?: string
          question_id?: string | null
          report_id?: string
          storage_path?: string
        }
        Relationships: [
          {
            foreignKeyName: "photos_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "photos_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "reports"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          city_id: string | null
          created_at: string
          curator_id: string | null
          email: string | null
          full_name: string
          id: string
          notify_prefs: Json
          phone: string | null
          role: Database["public"]["Enums"]["user_role"]
          status: Database["public"]["Enums"]["user_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          city_id?: string | null
          created_at?: string
          curator_id?: string | null
          email?: string | null
          full_name: string
          id: string
          phone?: string | null
          role: Database["public"]["Enums"]["user_role"]
          status?: Database["public"]["Enums"]["user_status"]
          updated_at?: string
        }
        Update: {
          city_id?: string | null
          created_at?: string
          curator_id?: string | null
          email?: string | null
          full_name?: string
          id?: string
          phone?: string | null
          role?: Database["public"]["Enums"]["user_role"]
          status?: Database["public"]["Enums"]["user_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "profiles_city_id_fkey"
            columns: ["city_id"]
            isOneToOne: false
            referencedRelation: "cities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profiles_curator_id_fkey"
            columns: ["curator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          endpoint: string
          id: string
          p256dh: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          auth: string
          created_at?: string
          endpoint: string
          id?: string
          p256dh: string
          user_id: string
        }
        Update: {
          auth?: string
          created_at?: string
          endpoint?: string
          id?: string
          p256dh?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "push_subscriptions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      question_options: {
        Row: {
          id: string
          label: string
          points: number
          position: number
          question_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          label?: string
          points: number
          position: number
          question_id: string
        }
        Update: {
          id?: string
          label?: string
          points?: number
          position?: number
          question_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "question_options_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
        ]
      }
      questionnaire_versions: {
        Row: {
          created_at: string
          id: string
          number: number
          published_at: string | null
          questionnaire_id: string
          status: Database["public"]["Enums"]["version_status"]
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          number: number
          published_at?: string | null
          questionnaire_id: string
          status?: Database["public"]["Enums"]["version_status"]
        }
        Update: {
          created_at?: string
          id?: string
          number?: number
          published_at?: string | null
          questionnaire_id?: string
          status?: Database["public"]["Enums"]["version_status"]
        }
        Relationships: [
          {
            foreignKeyName: "questionnaire_versions_questionnaire_id_fkey"
            columns: ["questionnaire_id"]
            isOneToOne: false
            referencedRelation: "questionnaires"
            referencedColumns: ["id"]
          },
        ]
      }
      questionnaires: {
        Row: {
          copied_from_id: string | null
          created_at: string
          id: string
          name: string
        }
        ComputedFields: never
        Insert: {
          copied_from_id?: string | null
          created_at?: string
          id?: string
          name: string
        }
        Update: {
          copied_from_id?: string | null
          created_at?: string
          id?: string
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "questionnaires_copied_from_id_fkey"
            columns: ["copied_from_id"]
            isOneToOne: false
            referencedRelation: "questionnaires"
            referencedColumns: ["id"]
          },
        ]
      }
      questions: {
        Row: {
          category_id: string
          hints: string[]
          id: string
          lineage_id: string
          not_applicable: Database["public"]["Enums"]["not_applicable_rule"]
          note_required_below: number | null
          photo: Database["public"]["Enums"]["photo_rule"]
          position: number
          section_id: string
          show_if_option_ids: string[] | null
          show_if_question_id: string | null
          text: string
          timer: Json | null
          version_id: string
        }
        ComputedFields: never
        Insert: {
          category_id: string
          hints?: string[]
          id?: string
          lineage_id?: string
          not_applicable?: Database["public"]["Enums"]["not_applicable_rule"]
          note_required_below?: number | null
          photo?: Database["public"]["Enums"]["photo_rule"]
          position: number
          section_id: string
          show_if_option_ids?: string[] | null
          show_if_question_id?: string | null
          text: string
          timer?: Json | null
          version_id: string
        }
        Update: {
          category_id?: string
          hints?: string[]
          id?: string
          lineage_id?: string
          not_applicable?: Database["public"]["Enums"]["not_applicable_rule"]
          note_required_below?: number | null
          photo?: Database["public"]["Enums"]["photo_rule"]
          position?: number
          section_id?: string
          show_if_option_ids?: string[] | null
          show_if_question_id?: string | null
          text?: string
          timer?: Json | null
          version_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "questions_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "questions_version_id_fkey"
            columns: ["version_id"]
            isOneToOne: false
            referencedRelation: "questionnaire_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "questions_version_id_section_id_fkey"
            columns: ["version_id", "section_id"]
            isOneToOne: false
            referencedRelation: "sections"
            referencedColumns: ["version_id", "id"]
          },
          {
            foreignKeyName: "questions_version_id_show_if_question_id_fkey"
            columns: ["version_id", "show_if_question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["version_id", "id"]
          },
        ]
      }
      report_returns: {
        Row: {
          answers: Json
          comment: string
          created_at: string
          id: string
          photo_ids: string[]
          question_ids: string[]
          report_id: string
          request_id: string | null
          returned_by: string | null
        }
        ComputedFields: never
        Insert: {
          answers?: Json
          comment: string
          created_at?: string
          id?: string
          photo_ids?: string[]
          question_ids?: string[]
          report_id: string
          request_id?: string | null
          returned_by?: string | null
        }
        Update: {
          answers?: Json
          comment?: string
          created_at?: string
          id?: string
          photo_ids?: string[]
          question_ids?: string[]
          report_id?: string
          request_id?: string | null
          returned_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "report_returns_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "reports"
            referencedColumns: ["id"]
          },
        ]
      }
      reports: {
        Row: {
          assignment_id: string
          created_at: string
          guests: number | null
          id: string
          questionnaire_version_id: string
          receipt_amount: number | null
          receipt_path: string | null
          review: string | null
          score_details: Json | null
          score_max: number | null
          score_points: number | null
          submitted_at: string | null
          time_marks: Json
          updated_at: string
          visit_ended_at: string | null
          visit_started_at: string | null
          waiter_name: string | null
        }
        ComputedFields: never
        Insert: {
          assignment_id: string
          created_at?: string
          guests?: number | null
          id?: string
          // Версию ставит триггер reports_fill_version из задания.
          questionnaire_version_id?: string
          receipt_amount?: number | null
          receipt_path?: string | null
          review?: string | null
          score_details?: Json | null
          score_max?: number | null
          score_points?: number | null
          submitted_at?: string | null
          time_marks?: Json
          updated_at?: string
          visit_ended_at?: string | null
          visit_started_at?: string | null
          waiter_name?: string | null
        }
        Update: {
          assignment_id?: string
          created_at?: string
          guests?: number | null
          id?: string
          questionnaire_version_id?: string
          receipt_amount?: number | null
          receipt_path?: string | null
          review?: string | null
          score_details?: Json | null
          score_max?: number | null
          score_points?: number | null
          submitted_at?: string | null
          time_marks?: Json
          updated_at?: string
          visit_ended_at?: string | null
          visit_started_at?: string | null
          waiter_name?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "reports_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: true
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_questionnaire_version_id_fkey"
            columns: ["questionnaire_version_id"]
            isOneToOne: false
            referencedRelation: "questionnaire_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      role_permissions: {
        Row: {
          permission: string
          role: Database["public"]["Enums"]["user_role"]
        }
        ComputedFields: never
        Insert: {
          permission: string
          role: Database["public"]["Enums"]["user_role"]
        }
        Update: {
          permission?: string
          role?: Database["public"]["Enums"]["user_role"]
        }
        Relationships: [
          {
            foreignKeyName: "role_permissions_permission_fkey"
            columns: ["permission"]
            isOneToOne: false
            referencedRelation: "permissions"
            referencedColumns: ["code"]
          },
        ]
      }
      sections: {
        Row: {
          id: string
          position: number
          title: string
          version_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          position: number
          title: string
          version_id: string
        }
        Update: {
          id?: string
          position?: number
          title?: string
          version_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sections_version_id_fkey"
            columns: ["version_id"]
            isOneToOne: false
            referencedRelation: "questionnaire_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      manager_locations: {
        Row: { manager_id: string; location_id: string; created_at: string }
        Insert: { manager_id: string; location_id: string }
        Update: never
        Relationships: []
      }
      venue_report_emails: {
        Row: {
          id: string
          report_id: string
          request: string
          to_email: string
          status: string
          provider_id: string | null
          error: string | null
          created_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: never
        Update: never
        Relationships: []
      }
      venue_reports: {
        Row: {
          id: string
          location_id: string
          month: string
          period_ids: string[]
          status: string
          hidden_notes: string[]
          hidden_photos: string[]
          summary: string | null
          recommendations: string | null
          reviewed: boolean
          show_time: boolean
          manager_email: string | null
          snapshot: Json | null
          sent_at: string | null
          sent_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          location_id: string
          month: string
          period_ids?: string[]
          status?: string
          hidden_notes?: string[]
          hidden_photos?: string[]
          summary?: string | null
          recommendations?: string | null
          reviewed?: boolean
          show_time?: boolean
          manager_email?: string | null
          snapshot?: Json | null
          sent_at?: string | null
          sent_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          location_id?: string
          month?: string
          period_ids?: string[]
          status?: string
          hidden_notes?: string[]
          hidden_photos?: string[]
          summary?: string | null
          recommendations?: string | null
          reviewed?: boolean
          show_time?: boolean
          manager_email?: string | null
          snapshot?: Json | null
          sent_at?: string | null
          sent_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      agent_can_edit: { Args: { assignment: string }; Returns: boolean }
      can_plan_assignment: { Args: { assignment: string }; Returns: boolean }
      can_see_assignment: { Args: { assignment: string }; Returns: boolean }
      can_see_location: { Args: { location: string }; Returns: boolean }
      can_see_profile: { Args: { profile: string }; Returns: boolean }
      assignment_history: {
        Args: { task: string }
        Returns: {
          actor_name: string | null
          comment: string | null
          created_at: string
          from_value: string | null
          to_value: string | null
        }[]
      }
      agent_history: {
        Args: never
        Returns: {
          address: string
          brand_name: string
          check_limit: number
          id: string
          payout_amount: number | null
          payout_id: string | null
          payout_status: Database["public"]["Enums"]["payout_status"] | null
          period_ends_on: string
          period_starts_on: string
          receipt_amount: number | null
          received_at: string | null
          score_max: number | null
          score_points: number | null
          sent_at: string | null
          status: Database["public"]["Enums"]["assignment_status"]
          submitted_at: string | null
        }[]
      }
      can_see_report: { Args: { assignment: string }; Returns: boolean }
      delete_push_subscription: { Args: { endpoint: string }; Returns: undefined }
      save_push_subscription: {
        Args: { auth_key: string; endpoint: string; p256dh: string }
        Returns: undefined
      }
      change_my_password: {
        Args: { current_password: string; new_password: string }
        Returns: undefined
      }
      my_profile: {
        Args: never
        Returns: {
          city_name: string | null
          curator_name: string | null
          email: string | null
          full_name: string
          notify_prefs: Json
          phone: string | null
          role: Database["public"]["Enums"]["user_role"]
        }[]
      }
      set_notify_prefs: { Args: { prefs: Json }; Returns: undefined }
      update_my_profile: {
        Args: { full_name: string; phone: string }
        Returns: undefined
      }
      mark_payouts: {
        Args: { action: string; payouts: string[] }
        Returns: number
      }
      payout_periods: {
        Args: never
        Returns: { ends_on: string; id: string; pending: number; starts_on: string }[]
      }
      payouts_register: {
        Args: { period: string }
        Returns: {
          address: string
          agent_id: string
          agent_name: string | null
          amount: number
          assignment_id: string
          brand_name: string
          check_limit: number
          city_name: string
          id: string
          receipt_amount: number | null
          received_at: string | null
          sent_at: string | null
          status: Database["public"]["Enums"]["payout_status"]
          visit_at: string | null
        }[]
      }
      return_report: {
        Args: { assignment: string; comment: string; questions?: string[]; request?: string }
        Returns: Database["public"]["Enums"]["assignment_status"]
      }
      review_queue: {
        Args: { task?: string }
        Returns: {
          address: string
          agent_name: string | null
          brand_name: string
          check_limit: number
          city_name: string
          curator_name: string | null
          id: string
          period_ends_on: string
          period_starts_on: string
          receipt_amount: number | null
          return_comment: string | null
          returns: number
          score_max: number | null
          score_points: number | null
          status: Database["public"]["Enums"]["assignment_status"]
          submitted_at: string | null
          updated_at: string
          curator_approved_at: string | null
          admin_returned: boolean
        }[]
      }
      change_assignment: {
        Args: {
          action: string
          agent?: string
          assignment: string
          comment?: string
          request?: string
        }
        Returns: Database['public']['Enums']['assignment_status']
      }
      assign_questionnaire: {
        Args: { brand_ids: string[]; questionnaire: string }
        Returns: undefined
      }
      create_questionnaire: {
        Args: { brand_ids?: string[]; name: string; source_version?: string }
        Returns: string
      }
      deactivate_curator: {
        Args: { curator: string; successor?: string }
        Returns: undefined
      }
      edit_questionnaire: {
        Args: { questionnaire: string }
        Returns: string
      }
      ensure_period: {
        Args: { day: string }
        Returns: {
          created_at: string
          deadline: string
          ends_on: string
          id: string
          starts_on: string
        }
        SetofOptions: {
          from: "*"
          to: "periods"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      has_permission: { Args: { permission: string }; Returns: boolean }
      in_scope: { Args: { city: string }; Returns: boolean }
      my_scope_city: { Args: Record<PropertyKey, never>; Returns: string | null }
      my_role: {
        Args: Record<PropertyKey, never>
        Returns: Database["public"]["Enums"]["user_role"]
      }
      question_version: { Args: { question: string }; Returns: string }
      report_assignment: { Args: { report: string }; Returns: string }
      storage_assignment: { Args: { name: string }; Returns: string }
      version_is_readable: { Args: { version: string }; Returns: boolean }
      plan_periods: {
        Args: Record<PropertyKey, never>
        Returns: {
            created_at: string
            deadline: string
            ends_on: string
            id: string
            plan_sent_at: string | null
            starts_on: string
          }[]
      }
      set_period_deadline: {
        Args: { day: string; period: string }
        Returns: {
            created_at: string
            deadline: string
            ends_on: string
            id: string
            plan_sent_at: string | null
            starts_on: string
          }
      }
      send_plan: { Args: { period: string }; Returns: number }
      analytics_periods: {
        Args: Record<PropertyKey, never>
        Returns: { id: string; starts_on: string; ends_on: string; reports: number }[]
      }
      analytics_overview: {
        Args: { period: string; city?: string; brand?: string }
        Returns: Json
      }
      analytics_agents: {
        Args: { gap?: number; min_visits?: number }
        Returns: {
          agent_id: string
          bias: number | null
          city_id: string
          compared: number
          curator_id: string
          declined: number
          full_name: string
          label: string | null
          overdue: number
          percent: number | null
          returned: number
          submitted: number
          visits: number
        }[]
      }
      analytics_export_answers: {
        Args: { brand?: string; city?: string; period: string }
        Returns: {
          address: string
          brand_name: string
          category_code: string | null
          city_name: string
          maximum: number
          note: string | null
          percent: number | null
          points: number
          question_text: string
          section_title: string
          visited_at: string
        }[]
      }
      venue_months: {
        Args: never
        Returns: { month: string; periods: number }[]
      }
      venue_month: {
        Args: { month: string }
        Returns: {
          location_id: string
          brand_name: string
          address: string
          city_name: string
          visits: number
          planned: number
          percent: number | null
          report_id: string | null
          state: string
          reviewed: boolean
          manager_email: string | null
          sent_at: string | null
        }[]
      }
      venue_reports_generate: {
        Args: { month: string; location?: string }
        Returns: number
      }
      venue_report: { Args: { report: string }; Returns: Json }
      venue_report_logo: { Args: { report: string }; Returns: string | null }
      manager_reports: {
        Args: Record<string, never>
        Returns: {
          id: string
          location_id: string
          brand_name: string
          address: string
          month: string
          percent: number | null
          sent_at: string
        }[]
      }
      manager_report: { Args: { report: string }; Returns: Json }
      team_city_admins: {
        Args: Record<string, never>
        Returns: {
          id: string
          full_name: string
          email: string | null
          city_id: string
          status: Database['public']['Enums']['user_status']
          signed_in: boolean
        }[]
      }
      team_managers: {
        Args: Record<string, never>
        Returns: {
          id: string
          full_name: string
          email: string | null
          status: Database['public']['Enums']['user_status']
          signed_in: boolean
          location_ids: string[]
        }[]
      }
      venue_report_mark_sent: { Args: { report: string }; Returns: Json }
      venue_email_start: {
        Args: { report: string; request: string }
        Returns: Database['public']['Tables']['venue_report_emails']['Row']
      }
      venue_email_finish: {
        Args: { email: string; provider: string | null; failure: string | null }
        Returns: Json
      }
      ai_usage_take: { Args: { report: string }; Returns: boolean }
      archive_import: {
        Args: {
          location: string
          version: string
          visited_on: string
          started_at: string | null
          ended_at: string | null
          guests: number | null
          waiter: string | null
          answers: Json
          points: number
          maximum: number
          details: Json
        }
        Returns: string
      }
      analytics_location: {
        Args: { location: string; period: string; size?: number }
        Returns: Json
      }
      analytics_locations: {
        Args: { period: string; city?: string; brand?: string }
        Returns: {
          location_id: string
          brand_name: string
          address: string
          city_name: string
          percent: number | null
          points: number | null
          maximum: number | null
          reports: number
          previous: number | null
          categories: Json
          place: number
        }[]
      }
      analytics_questions: {
        Args: { period: string; city?: string; brand?: string; location?: string }
        Returns: {
          lineage_id: string
          question_text: string
          category_id: string
          category_code: string
          section_title: string
          percent: number | null
          previous: number | null
          answers: number
          locations: number
          low_locations: number
        }[]
      }
      analytics_trend: {
        Args: { period: string; city?: string; brand?: string; location?: string; size?: number }
        Returns: {
          period_id: string
          starts_on: string
          ends_on: string
          percent: number | null
          reports: number
        }[]
      }
      board_periods: {
        Args: Record<PropertyKey, never>
        Returns: {
          deadline: string
          ends_on: string
          id: string
          overdue: number
          starts_on: string
        }[]
      }
      board_tasks: {
        Args: { period: string }
        Returns: {
          id: string
          status: Database['public']['Enums']['assignment_status']
          location_id: string
          brand_name: string
          address: string
          city_name: string
          curator_id: string
          agent_id: string | null
          agent_name: string | null
          reason: string | null
          return_comment: string | null
          late_until: string | null
          check_limit: number
          requirements: string[]
          questions: number
          answered: number
          score_points: number | null
          score_max: number | null
          receipt_amount: number | null
          photos: number | null
          updated_at: string
        }[]
      }
      agent_tasks: {
        Args: { task?: string }
        Returns: {
          id: string
          status: Database['public']['Enums']['assignment_status']
          period_starts_on: string
          period_ends_on: string
          deadline: string | null
          brand_name: string
          address: string
          city_name: string
          check_limit: number
          questionnaire_version_id: string
          questions: number
          answered: number
          requirements: string[]
          curator_name: string | null
          return_comment: string | null
          updated_at: string
        }[]
      }
      board_agents: {
        Args: { assignment: string }
        Returns: {
          id: string
          full_name: string
          phone: string | null
          active_tasks: number
          last_visit_at: string | null
        }[]
      }
      set_requirements: { Args: { assignment: string; requirements: string[] }; Returns: undefined }
      plan_rows: {
        Args: { period: string }
        Returns: {
          address: string
          assignment_curator_id: string | null
          assignment_id: string | null
          assignment_requirements: string[] | null
          assignment_status: Database['public']['Enums']['assignment_status'] | null
          brand_name: string
          cancelled: boolean
          check_limit: number
          city_id: string
          city_name: string
          has_questionnaire: boolean
          item_changed: boolean | null
          item_curator_id: string | null
          item_included: boolean | null
          item_requirements: string[] | null
          last_score_max: number | null
          last_score_points: number | null
          last_visit_at: string | null
          location_active: boolean
          location_curator_id: string | null
          location_id: string
          template: string[]
        }[]
      }
      save_version_content: {
        Args: { content: Json; version: string }
        Returns: undefined
      }
      team_agents: {
        Args: Record<PropertyKey, never>
        Returns: {
          city_id: string
          curator_id: string
          full_name: string
          id: string
          invite_expires_at: string | null
          joined: boolean
          phone: string
          status: Database['public']['Enums']['user_status']
          task_label: string | null
          task_status: Database['public']['Enums']['assignment_status'] | null
          visits: number
        }[]
      }
      team_curators: {
        Args: Record<PropertyKey, never>
        Returns: {
          agents: number
          city_id: string
          email: string
          full_name: string
          id: string
          joined: boolean
          open_tasks: number
          status: Database['public']['Enums']['user_status']
        }[]
      }
    }
    Enums: {
      assignment_status:
        | "planned"
        | "assigned"
        | "accepted"
        | "in_progress"
        | "curator_review"
        | "admin_review"
        | "approved"
        | "declined"
        | "returned"
        | "overdue"
        | "cancelled"
      location_status: "active" | "paused"
      not_applicable_rule: "forbidden" | "max" | "exclude"
      payout_status: "pending" | "sent" | "received"
      photo_rule: "none" | "low_score" | "required"
      user_role: "admin" | "curator" | "agent" | "manager" | "city_admin"
      user_status: "active" | "deactivated"
      version_status: "draft" | "published"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      assignment_status: [
        "planned",
        "assigned",
        "accepted",
        "in_progress",
        "curator_review",
        "admin_review",
        "approved",
        "declined",
        "returned",
        "overdue",
        "cancelled",
      ],
      location_status: ["active", "paused"],
      not_applicable_rule: ["forbidden", "max", "exclude"],
      payout_status: ["pending", "sent", "received"],
      photo_rule: ["none", "low_score", "required"],
      user_role: ["admin", "curator", "agent", "manager", "city_admin"],
      user_status: ["active", "deactivated"],
      version_status: ["draft", "published"],
    },
  },
} as const
