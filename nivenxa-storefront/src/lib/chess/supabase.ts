// Chess code keeps importing the non-session clients from here; they now live in the platform layer (src/platform/server/supabase.ts)
// because admin, feedback and API code that is not Chess also uses them. No behaviour changed.
export { getSupabase, getSupabaseAdmin } from '@/platform/server/supabase'
