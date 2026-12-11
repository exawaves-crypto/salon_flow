import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';

interface DeactivatedRow {
  user_id: string;
  email: string;
  full_name: string;
  role: string;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const supabaseServiceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

    if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceRoleKey) {
      return jsonResponse({ error: 'Missing Supabase environment configuration' }, 500);
    }

    const watchdogSecret = Deno.env.get('SESSION_WATCHDOG_SECRET');
    const providedSecret = req.headers.get('x-watchdog-secret');
    const authHeader = req.headers.get('Authorization');

    const adminClient = createClient(supabaseUrl, supabaseServiceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    let authorized = false;

    if (watchdogSecret && providedSecret === watchdogSecret) {
      authorized = true;
    } else if (authHeader) {
      const userClient = createClient(supabaseUrl, supabaseAnonKey, {
        global: { headers: { Authorization: authHeader } },
      });
      const {
        data: { user: caller },
      } = await userClient.auth.getUser();

      if (caller) {
        const { data: callerProfile } = await adminClient
          .from('profiles')
          .select('id, is_active')
          .eq('id', caller.id)
          .single();
        if (callerProfile?.is_active) {
          authorized = true;
        }
      }
    }

    if (!authorized) {
      return jsonResponse({ error: 'Unauthorized watchdog trigger' }, 401);
    }

    const { data, error } = await adminClient.rpc('sweep_abandoned_sessions');
    if (error) {
      return jsonResponse({ error: error.message || 'Watchdog sweep failed' }, 500);
    }

    const deactivatedRows = (data ?? []) as DeactivatedRow[];

    for (const row of deactivatedRows) {
      await adminClient.auth.admin.updateUserById(row.user_id, {
        ban_duration: '876000h',
      });
    }

    return jsonResponse({
      success: true,
      deactivated_count: deactivatedRows.length,
      deactivated_users: deactivatedRows.map((row) => ({
        user_id: row.user_id,
        full_name: row.full_name,
        role: row.role,
      })),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    return jsonResponse({ error: message }, 500);
  }
});
