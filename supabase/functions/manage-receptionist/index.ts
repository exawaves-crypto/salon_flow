import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';

interface ManageReceptionistPayload {
  action?: 'toggle_status' | 'update_profile' | 'reset_password' | 'update_email';
  user_id?: string;
  is_active?: boolean;
  full_name?: string;
  phone?: string | null;
  new_password?: string;
  confirm_password?: string;
  require_password_change?: boolean;
  email?: string;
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
        .update({
          is_active: nextActive,
          account_status: nextActive ? 'ACTIVE' : 'DEACTIVATED',
          requires_admin_reactivation: false,
          abandoned_at: nextActive ? null : targetProfile.abandoned_at,
          deactivated_at: nextActive ? null : new Date().toISOString(),
          deactivated_reason: nextActive ? null : 'Manual Admin deactivation',
        })
        .eq('id', targetId)
        .select('*')
        .single();

      if (updateErr) {
        await adminClient.auth.admin.updateUserById(targetId, {
          ban_duration: targetProfile.is_active ? 'none' : '876000h',
        });
        return jsonResponse({ error: updateErr.message }, 400);
      }

      const wasAbandoned = Boolean(targetProfile.requires_admin_reactivation);
      const actionName = nextActive
        ? (wasAbandoned ? 'USER_REACTIVATED' : 'USER_ACTIVATED')
        : 'USER_DEACTIVATED';

      const { error: auditErr } = await adminClient.from('audit_logs').insert({
        user_id: caller.id,
        user_role: 'ADMIN',
        action: actionName,
        entity_type: 'PROFILE',
        entity_id: targetId,
        old_values: {
          is_active: targetProfile.is_active,
          account_status: targetProfile.account_status ?? (targetProfile.is_active ? 'ACTIVE' : 'DEACTIVATED'),
        },
        new_values: {
          is_active: nextActive,
          account_status: nextActive ? 'ACTIVE' : 'DEACTIVATED',
          requires_admin_reactivation: false,
        },
        metadata: {
          staff_name: targetProfile.full_name,
          full_name: targetProfile.full_name,
          reactivated_from_abandoned: nextActive && wasAbandoned,
        },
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

    if (body.action === 'update_email') {
      const nextEmail = String(body.email ?? '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
        return jsonResponse({ error: 'Please enter a valid email address.' }, 400);
      }
      const oldEmail = String(targetProfile.email || '').trim().toLowerCase();
      if (nextEmail === oldEmail) {
        return jsonResponse({ error: 'New email is identical to the current email.' }, 400);
      }

      const { data: dupProfile } = await adminClient
        .from('profiles')
        .select('id')
        .ilike('email', nextEmail)
        .neq('id', targetId)
        .maybeSingle();

      if (dupProfile) {
        return jsonResponse({ error: 'This email address is already registered to another user.' }, 409);
      }

      const { error: authEmailErr } = await adminClient.auth.admin.updateUserById(targetId, {
        email: nextEmail,
        email_confirm: true,
      });

      if (authEmailErr) {
        return jsonResponse({ error: authEmailErr.message }, 400);
      }

      const { data: updated, error: updateErr } = await adminClient
        .from('profiles')
        .update({ email: nextEmail })
        .eq('id', targetId)
        .select('*')
        .single();

      if (updateErr) {
        await adminClient.auth.admin.updateUserById(targetId, {
          email: oldEmail,
          email_confirm: true,
        });
        return jsonResponse({ error: updateErr.message }, 500);
      }

      await adminClient
        .from('staff_profiles')
        .update({ email: nextEmail })
        .eq('profile_id', targetId);

      await adminClient.from('audit_logs').insert({
        user_id: caller.id,
        user_role: 'ADMIN',
        action: 'USER_EMAIL_CHANGED',
        entity_type: 'PROFILE',
        entity_id: targetId,
        old_values: { email: targetProfile.email },
        new_values: { email: nextEmail },
        metadata: {
          staff_name: targetProfile.full_name,
          full_name: targetProfile.full_name,
          email_confirmation_sent: false,
        },
      });

      return jsonResponse({ profile: updated });
    }

    if (body.action === 'reset_password') {
      const newPassword = body.new_password ?? '';
      if (newPassword.length < 8) {
        return jsonResponse({ error: 'New password must be at least 8 characters.' }, 400);
      }
      if (body.confirm_password !== undefined && newPassword !== body.confirm_password) {
        return jsonResponse({ error: 'Temporary password and confirmation do not match.' }, 400);
      }

      const requireChange = Boolean(body.require_password_change);

      const { error: pwErr } = await adminClient.auth.admin.updateUserById(targetId, {
        password: newPassword,
      });

      if (pwErr) {
        return jsonResponse({ error: pwErr.message }, 400);
      }

      await adminClient
        .from('profiles')
        .update({ must_change_password: requireChange })
        .eq('id', targetId);

      const { error: auditErr } = await adminClient.from('audit_logs').insert({
        user_id: caller.id,
        user_role: 'ADMIN',
        action: 'USER_PASSWORD_RESET',
        entity_type: 'PROFILE',
        entity_id: targetId,
        old_values: null,
        new_values: { reset_by: caller.id, require_password_change: requireChange },
        metadata: {
          staff_name: targetProfile.full_name,
          full_name: targetProfile.full_name,
        },
      });
      if (auditErr) {
        console.error('Failed to log receptionist password reset audit event:', auditErr.message);
      }

      return jsonResponse({ success: true, must_change_password: requireChange });
    }

    return jsonResponse({ error: 'Unsupported action' }, 400);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    return jsonResponse({ error: message }, 500);
  }
});
