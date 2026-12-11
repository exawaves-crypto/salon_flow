import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
    },
  });
}

interface ManageStaffAccountPayload {
  action?: 'create_login' | 'toggle_status' | 'reset_password' | 'sync_role' | 'delete_staff' | 'update_email';
  staff_id?: string;
  email?: string;
  password?: string;
  confirm_password?: string;
  require_password_change?: boolean;
  is_active?: boolean;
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
      return jsonResponse({ error: 'Unauthorized: invalid or expired session' }, 401);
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

    let body: ManageStaffAccountPayload;
    try {
      body = (await req.json()) as ManageStaffAccountPayload;
    } catch {
      return jsonResponse({ error: 'Invalid JSON request body' }, 400);
    }

    const staffId = body.staff_id;

    if (!staffId) {
      return jsonResponse({ error: 'staff_id is required' }, 400);
    }

    const { data: staff, error: staffErr } = await adminClient
      .from('staff_profiles')
      .select('*')
      .eq('id', staffId)
      .single();

    if (staffErr || !staff) {
      return jsonResponse({ error: 'Staff profile not found' }, 404);
    }

    const expectedRole =
      typeof staff.designation === 'string' &&
      staff.designation.trim().toLowerCase() === 'receptionist'
        ? 'RECEPTIONIST'
        : 'STAFF';

    if (body.action === 'create_login') {
      if (staff.employment_status === 'INACTIVE') {
        return jsonResponse(
          { error: 'Cannot create a login for an inactive staff member. Activate their profile first.' },
          400,
        );
      }

      if (staff.profile_id) {
        return jsonResponse({ error: 'This staff member already has a login account.' }, 400);
      }

      const email = body.email?.trim().toLowerCase() ?? '';
      const password = body.password ?? '';

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return jsonResponse({ error: 'Valid login email is required.' }, 400);
      }
      if (password.length < 8) {
        return jsonResponse({ error: 'Password must be at least 8 characters.' }, 400);
      }

      // Ensure email is unique across all user profiles & other staff profiles
      const [{ data: existingProfile }, { data: existingOtherStaff }] = await Promise.all([
        adminClient.from('profiles').select('id').ilike('email', email).maybeSingle(),
        adminClient
          .from('staff_profiles')
          .select('id')
          .neq('id', staff.id)
          .ilike('email', email)
          .maybeSingle(),
      ]);

      if (existingProfile || existingOtherStaff) {
        return jsonResponse(
          {
            error:
              'This email is already assigned to another team member or login account. Each role must have its own unique email.',
          },
          400,
        );
      }

      const { data: createdAuth, error: createAuthErr } = await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: {
          full_name: staff.full_name,
          role: expectedRole,
        },
      });

      if (createAuthErr || !createdAuth.user) {
        return jsonResponse({ error: createAuthErr?.message || 'Unable to create auth account' }, 400);
      }

      const newUserId = createdAuth.user.id;

      const { data: newProfile, error: profErr } = await adminClient
        .from('profiles')
        .insert({
          id: newUserId,
          full_name: staff.full_name,
          email,
          phone: staff.phone,
          role: expectedRole,
          is_active: true,
        })
        .select('*')
        .single();

      if (profErr) {
        await adminClient.auth.admin.deleteUser(newUserId);
        return jsonResponse({ error: profErr.message }, 400);
      }

      const { error: linkErr } = await adminClient
        .from('staff_profiles')
        .update({ profile_id: newUserId, email: staff.email || email })
        .eq('id', staff.id);

      if (linkErr) {
        await adminClient.from('profiles').delete().eq('id', newUserId);
        await adminClient.auth.admin.deleteUser(newUserId);
        return jsonResponse({ error: linkErr.message }, 400);
      }

      const { error: auditErr } = await adminClient.from('audit_logs').insert({
        user_id: caller.id,
        user_role: 'ADMIN',
        action: 'STAFF_LOGIN_CREATED',
        entity_type: 'STAFF_PROFILE',
        entity_id: staff.id,
        new_values: { profile_id: newUserId, email, role: expectedRole },
        metadata: { employee_code: staff.employee_code, full_name: staff.full_name, role: expectedRole },
      });
      if (auditErr) {
        console.error('Failed to log STAFF_LOGIN_CREATED audit event:', auditErr.message);
      }

      return jsonResponse({ profile: newProfile });
    }

    if (body.action === 'delete_staff') {
      if (staff.profile_id && staff.profile_id === caller.id) {
        return jsonResponse({ error: 'You cannot delete your own active login account.' }, 400);
      }

      const [
        assignRes,
        salaryRes,
        paymentRes,
        adjRes,
      ] = await Promise.all([
        adminClient
          .from('staff_service_assignments')
          .select('id', { count: 'exact', head: true })
          .eq('staff_id', staff.id),
        adminClient
          .from('staff_daily_salary')
          .select('id', { count: 'exact', head: true })
          .eq('staff_id', staff.id),
        adminClient
          .from('staff_salary_payments')
          .select('id', { count: 'exact', head: true })
          .eq('staff_id', staff.id),
        adminClient
          .from('staff_salary_adjustments')
          .select('id', { count: 'exact', head: true })
          .eq('staff_id', staff.id),
      ]);

      let loginRefs = 0;
      if (staff.profile_id) {
        const [txRes, ccRes, reqRes] = await Promise.all([
          adminClient
            .from('transactions')
            .select('id', { count: 'exact', head: true })
            .eq('created_by', staff.profile_id),
          adminClient
            .from('cash_closings')
            .select('id', { count: 'exact', head: true })
            .eq('receptionist_id', staff.profile_id),
          adminClient
            .from('approval_requests')
            .select('id', { count: 'exact', head: true })
            .eq('requested_by', staff.profile_id),
        ]);
        loginRefs = (txRes.count ?? 0) + (ccRes.count ?? 0) + (reqRes.count ?? 0);
      }

      const staffHistoryRefs =
        (assignRes.count ?? 0) +
        (salaryRes.count ?? 0) +
        (paymentRes.count ?? 0) +
        (adjRes.count ?? 0) +
        loginRefs;

      if (staffHistoryRefs > 0) {
        return jsonResponse(
          {
            error: `Cannot permanently delete ${staff.full_name} because historical bills, service attributions, salaries, or cash closings exist. Use Deactivate instead to disable access safely.`,
          },
          400,
        );
      }

      const linkedProfileId = staff.profile_id as string | null;

      const { error: delStaffErr } = await adminClient
        .from('staff_profiles')
        .delete()
        .eq('id', staff.id);

      if (delStaffErr) {
        return jsonResponse({ error: delStaffErr.message }, 400);
      }

      if (linkedProfileId) {
        await adminClient.from('profiles').delete().eq('id', linkedProfileId);
        const { error: delAuthErr } = await adminClient.auth.admin.deleteUser(linkedProfileId);
        if (delAuthErr) {
          console.error('Failed to delete auth user during staff delete:', delAuthErr.message);
        }
      }

      const { error: auditErr } = await adminClient.from('audit_logs').insert({
        user_id: caller.id,
        user_role: 'ADMIN',
        action: 'STAFF_DELETED',
        entity_type: 'STAFF_PROFILE',
        entity_id: staff.id,
        old_values: staff,
        metadata: {
          employee_code: staff.employee_code,
          full_name: staff.full_name,
          deleted_login: Boolean(linkedProfileId),
        },
      });
      if (auditErr) {
        console.error('Failed to log STAFF_DELETED audit event:', auditErr.message);
      }

      return jsonResponse({ ok: true });
    }

    if (!staff.profile_id) {
      return jsonResponse({ error: 'No login account is linked to this staff profile yet.' }, 400);
    }

    const targetProfileId = staff.profile_id;
    const { data: targetProfile } = await adminClient
      .from('profiles')
      .select('*')
      .eq('id', targetProfileId)
      .single();

    if (!targetProfile || !['STAFF', 'RECEPTIONIST'].includes(targetProfile.role)) {
      return jsonResponse({ error: 'Linked account cannot be managed from Staff Directory.' }, 400);
    }

    if (body.action === 'sync_role') {
      const nextEmail = staff.email ? String(staff.email).trim().toLowerCase() : null;
      const updateAuthPayload: {
        email?: string;
        email_confirm?: boolean;
        user_metadata: { full_name: string; role: string };
      } = {
        user_metadata: {
          full_name: staff.full_name,
          role: expectedRole,
        },
      };

      const profilePatch: {
        role: string;
        full_name: string;
        phone: string;
        email?: string;
      } = {
        role: expectedRole,
        full_name: staff.full_name,
        phone: staff.phone,
      };

      if (nextEmail && nextEmail !== String(targetProfile.email || '').trim().toLowerCase()) {
        updateAuthPayload.email = nextEmail;
        updateAuthPayload.email_confirm = true;
        profilePatch.email = nextEmail;
      }

      const { error: metaErr } = await adminClient.auth.admin.updateUserById(
        targetProfileId,
        updateAuthPayload,
      );
      if (metaErr) {
        return jsonResponse({ error: metaErr.message }, 400);
      }

      const { data: synced, error: syncErr } = await adminClient
        .from('profiles')
        .update(profilePatch)
        .eq('id', targetProfileId)
        .select('*')
        .single();
      if (syncErr) {
        return jsonResponse({ error: syncErr.message }, 400);
      }
      return jsonResponse({ profile: synced });
    }

    if (body.action === 'toggle_status') {
      const nextActive = Boolean(body.is_active);
      if (nextActive && staff.employment_status === 'INACTIVE') {
        return jsonResponse(
          { error: 'Cannot activate login while staff profile is Inactive. Activate the staff profile first.' },
          400,
        );
      }

      const { error: banErr } = await adminClient.auth.admin.updateUserById(targetProfileId, {
        ban_duration: nextActive ? 'none' : '876000h',
      });
      if (banErr) {
        return jsonResponse({ error: banErr.message }, 400);
      }

      const { data: updated, error: updErr } = await adminClient
        .from('profiles')
        .update({
          is_active: nextActive,
          account_status: nextActive ? 'ACTIVE' : 'DEACTIVATED',
          requires_admin_reactivation: false,
          abandoned_at: nextActive ? null : targetProfile.abandoned_at,
          deactivated_at: nextActive ? null : new Date().toISOString(),
          deactivated_reason: nextActive ? null : 'Manual Admin deactivation',
        })
        .eq('id', targetProfileId)
        .select('*')
        .single();

      if (updErr) {
        await adminClient.auth.admin.updateUserById(targetProfileId, {
          ban_duration: targetProfile.is_active ? 'none' : '876000h',
        });
        return jsonResponse({ error: updErr.message }, 400);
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
        entity_id: targetProfileId,
        old_values: {
          is_active: targetProfile.is_active,
          account_status: targetProfile.account_status ?? (targetProfile.is_active ? 'ACTIVE' : 'DEACTIVATED'),
          requires_admin_reactivation: Boolean(targetProfile.requires_admin_reactivation),
        },
        new_values: {
          is_active: nextActive,
          account_status: nextActive ? 'ACTIVE' : 'DEACTIVATED',
          requires_admin_reactivation: false,
        },
        metadata: {
          employee_code: staff.employee_code,
          staff_name: staff.full_name,
          full_name: staff.full_name,
          reactivated_from_abandoned: nextActive && wasAbandoned,
        },
      });
      if (auditErr) {
        console.error('Failed to log staff toggle_status audit event:', auditErr.message);
      }

      return jsonResponse({ profile: updated });
    }

    if (body.action === 'update_email') {
      const nextEmail = String(body.email ?? '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
        return jsonResponse({ error: 'Please enter a valid email address.' }, 400);
      }

      const currentEmail = String(targetProfile.email || '').trim().toLowerCase();
      if (nextEmail === currentEmail) {
        return jsonResponse({ error: 'New email is identical to the current email.' }, 400);
      }

      const { data: dupProfile } = await adminClient
        .from('profiles')
        .select('id')
        .ilike('email', nextEmail)
        .neq('id', targetProfileId)
        .maybeSingle();

      if (dupProfile) {
        return jsonResponse({ error: 'This email address is already registered to another user.' }, 409);
      }

      const { data: dupStaff } = await adminClient
        .from('staff_profiles')
        .select('id')
        .ilike('email', nextEmail)
        .neq('id', staff.id)
        .maybeSingle();

      if (dupStaff) {
        return jsonResponse({ error: 'This email address is already assigned to another staff profile.' }, 409);
      }

      const { error: authEmailErr } = await adminClient.auth.admin.updateUserById(targetProfileId, {
        email: nextEmail,
        email_confirm: true,
      });

      if (authEmailErr) {
        return jsonResponse({ error: authEmailErr.message }, 400);
      }

      const { data: updatedProfile, error: profEmailErr } = await adminClient
        .from('profiles')
        .update({ email: nextEmail })
        .eq('id', targetProfileId)
        .select('*')
        .single();

      if (profEmailErr) {
        await adminClient.auth.admin.updateUserById(targetProfileId, {
          email: currentEmail,
          email_confirm: true,
        });
        return jsonResponse({ error: profEmailErr.message }, 500);
      }

      await adminClient
        .from('staff_profiles')
        .update({ email: nextEmail })
        .eq('id', staff.id);

      const { error: auditErr } = await adminClient.from('audit_logs').insert({
        user_id: caller.id,
        user_role: 'ADMIN',
        action: 'USER_EMAIL_CHANGED',
        entity_type: 'PROFILE',
        entity_id: targetProfileId,
        old_values: { email: targetProfile.email },
        new_values: { email: nextEmail },
        metadata: {
          employee_code: staff.employee_code,
          staff_name: staff.full_name,
          full_name: staff.full_name,
          email_confirmation_sent: false,
        },
      });
      if (auditErr) {
        console.error('Failed to log USER_EMAIL_CHANGED audit event:', auditErr.message);
      }

      return jsonResponse({ profile: updatedProfile });
    }

    if (body.action === 'reset_password') {
      const newPassword = body.password ?? '';
      if (newPassword.length < 8) {
        return jsonResponse({ error: 'New password must be at least 8 characters.' }, 400);
      }
      if (body.confirm_password !== undefined && newPassword !== body.confirm_password) {
        return jsonResponse({ error: 'Temporary password and confirmation do not match.' }, 400);
      }

      const requireChange = Boolean(body.require_password_change);

      const { error: pwErr } = await adminClient.auth.admin.updateUserById(targetProfileId, {
        password: newPassword,
      });

      if (pwErr) {
        return jsonResponse({ error: pwErr.message }, 400);
      }

      await adminClient
        .from('profiles')
        .update({ must_change_password: requireChange })
        .eq('id', targetProfileId);

      const { error: auditErr } = await adminClient.from('audit_logs').insert({
        user_id: caller.id,
        user_role: 'ADMIN',
        action: 'USER_PASSWORD_RESET',
        entity_type: 'PROFILE',
        entity_id: targetProfileId,
        metadata: {
          employee_code: staff.employee_code,
          staff_name: staff.full_name,
          full_name: staff.full_name,
          email: targetProfile.email,
          require_password_change: requireChange,
        },
      });
      if (auditErr) {
        console.error('Failed to log staff password reset audit event:', auditErr.message);
      }

      return jsonResponse({ ok: true, must_change_password: requireChange });
    }

    return jsonResponse({ error: 'Unsupported action' }, 400);
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Unexpected server error' },
      500,
    );
  }
});
