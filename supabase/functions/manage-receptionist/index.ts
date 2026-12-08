import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';

interface ManageReceptionistPayload {
  action?: 'toggle_status' | 'update_profile' | 'reset_password';
  user_id?: string;
  is_active?: boolean;
  full_name?: string;
  phone?: string | null;
  new_password?: string;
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

    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return jsonResponse({ error: 'Missing authorization header' }, 401);
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const {
      data: { user: caller },
      error: authError,
    } = await userClient.auth.getUser();

    if (authError || !caller) {
      return jsonResponse({ error: 'Unauthorized' }, 401);
    }

    const adminClient = createClient(supabaseUrl, supabaseServiceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: callerProfile } = await adminClient
      .from('profiles')
      .select('id, role, is_active')
      .eq('id', caller.id)
      .single();

    if (!callerProfile || callerProfile.role !== 'ADMIN' || !callerProfile.is_active) {
      return jsonResponse({ error: 'Forbidden: active Admin role required' }, 403);
    }

    let body: ManageReceptionistPayload;
    try {
      body = (await req.json()) as ManageReceptionistPayload;
    } catch {
      return jsonResponse({ error: 'Invalid JSON request body' }, 400);
    }

    const targetId = body.user_id;

    if (!targetId) {
      return jsonResponse({ error: 'user_id is required' }, 400);
    }

    const { data: targetProfile, error: targetError } = await adminClient
      .from('profiles')
      .select('*')
      .eq('id', targetId)
      .single();

    if (targetError || !targetProfile) {
      return jsonResponse({ error: 'Target user not found' }, 404);
    }

    if (targetProfile.role !== 'RECEPTIONIST') {
      return jsonResponse({ error: 'Only receptionist accounts can be managed here.' }, 400);
    }

    if (body.action === 'toggle_status') {
      const nextActive = Boolean(body.is_active);

      // Update Supabase Auth ban status so disabled users cannot refresh/create sessions
      const { error: authUpdateErr } = await adminClient.auth.admin.updateUserById(targetId, {
        ban_duration: nextActive ? 'none' : '876000h', // ~100 years ban when disabled
      });

      if (authUpdateErr) {
        return jsonResponse({ error: authUpdateErr.message }, 400);
      }

      const { data: updated, error: updateErr } = await adminClient
        .from('profiles')
        .update({ is_active: nextActive })
        .eq('id', targetId)
        .select('*')
        .single();

      if (updateErr) {
        await adminClient.auth.admin.updateUserById(targetId, {
          ban_duration: targetProfile.is_active ? 'none' : '876000h',
        });
        return jsonResponse({ error: updateErr.message }, 400);
      }

      const { error: auditErr } = await adminClient.from('audit_logs').insert({
        user_id: caller.id,
        user_role: 'ADMIN',
        action: nextActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
        entity_type: 'PROFILE',
        entity_id: targetId,
        old_values: { is_active: targetProfile.is_active },
        new_values: { is_active: nextActive },
      });
      if (auditErr) {
        console.error('Failed to log receptionist toggle_status audit event:', auditErr.message);
      }

      return jsonResponse({ profile: updated });
    }

    if (body.action === 'update_profile') {
      const fullName = (body.full_name ?? targetProfile.full_name).trim();
      const phone = body.phone !== undefined ? (body.phone?.trim() || null) : targetProfile.phone;

      if (fullName.length < 2) {
        return jsonResponse({ error: 'Full name must be at least 2 characters.' }, 400);
      }

      const { data: updated, error: updateErr } = await adminClient
        .from('profiles')
        .update({ full_name: fullName, phone })
        .eq('id', targetId)
        .select('*')
        .single();

      if (updateErr) {
        return jsonResponse({ error: updateErr.message }, 400);
      }

      const { error: auditErr } = await adminClient.from('audit_logs').insert({
        user_id: caller.id,
        user_role: 'ADMIN',
        action: 'USER_UPDATED',
        entity_type: 'PROFILE',
        entity_id: targetId,
        old_values: { full_name: targetProfile.full_name, phone: targetProfile.phone },
        new_values: { full_name: updated.full_name, phone: updated.phone },
      });
      if (auditErr) {
        console.error('Failed to log receptionist update_profile audit event:', auditErr.message);
      }

      return jsonResponse({ profile: updated });
    }

    if (body.action === 'reset_password') {
      const newPassword = body.new_password ?? '';
      if (newPassword.length < 8) {
        return jsonResponse({ error: 'New password must be at least 8 characters.' }, 400);
      }

      const { error: pwErr } = await adminClient.auth.admin.updateUserById(targetId, {
        password: newPassword,
      });

      if (pwErr) {
        return jsonResponse({ error: pwErr.message }, 400);
      }

      const { error: auditErr } = await adminClient.from('audit_logs').insert({
        user_id: caller.id,
        user_role: 'ADMIN',
        action: 'USER_PASSWORD_RESET',
        entity_type: 'PROFILE',
        entity_id: targetId,
        old_values: null,
        new_values: { reset_by: caller.id },
      });
      if (auditErr) {
        console.error('Failed to log receptionist password reset audit event:', auditErr.message);
      }

      return jsonResponse({ success: true });
    }

    return jsonResponse({ error: 'Unsupported action' }, 400);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    return jsonResponse({ error: message }, 500);
  }
});
