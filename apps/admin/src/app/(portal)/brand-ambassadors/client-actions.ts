'use server';

import { randomInt } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { serviceSupabase } from '@fazoo/database';
import { requireStaff, isElevated } from '@/lib/auth';
import { createClientInputSchema, requireInternationalPhone } from '@fazoo/validation';
import { RATE_LIMIT_EXPORT_MAX, RATE_LIMIT_EXPORT_WINDOW_S } from '@fazoo/config';

function generatePassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#%^&*';
  let out = '';
  for (let i = 0; i < 14; i += 1) out += chars[randomInt(chars.length)];
  return out;
}

export type AddClientState = {
  error: string | null;
  created?: { full_name: string; email: string; password: string };
};

export async function addClientAction(
  _prev: AddClientState,
  formData: FormData,
): Promise<AddClientState> {
  const { client, profile } = await requireStaff();
  if (!isElevated(profile.role)) return { error: 'Not permitted.' };

  try {
    const limiter = serviceSupabase();
    const { data: allowed } = await limiter.rpc('check_rate_limit', {
      p_key: `create-client:${profile.id}`,
      p_max: RATE_LIMIT_EXPORT_MAX,
      p_window_seconds: RATE_LIMIT_EXPORT_WINDOW_S,
    });
    if (allowed === false) {
      return { error: 'Too many client creations. Please try again shortly.' };
    }
  } catch {
    return { error: 'Could not verify the request limit. Please try again shortly.' };
  }

  const parsed = createClientInputSchema.safeParse({
    full_name: formData.get('full_name'),
    email: formData.get('email'),
    phone: formData.get('phone'),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  }
  const v = parsed.data;

  let e164: string;
  try {
    e164 = requireInternationalPhone(v.phone);
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Enter a valid mobile number.' };
  }

  const password = generatePassword();
  let clientUserId: string;
  try {
    const { data: org } = await client
      .from('organizations')
      .select('slug')
      .eq('id', profile.organization_id)
      .single();
    const created = await serviceSupabase().auth.admin.createUser({
      email: v.email,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: v.full_name,
        phone: e164,
        organization_slug: org?.slug ?? undefined,
        requested_role: 'client',
      },
    });
    if (created.error || !created.data?.user?.id) {
      return { error: created.error?.message ?? 'Could not create the client account.' };
    }
    clientUserId = created.data.user.id;
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Could not create the client account.' };
  }

  // The signup trigger may create a transient BA/pending profile+membership.
  // Replace with an approved client membership in the acting admin's org.
  const { error } = await client.rpc('admin_create_client' as never, {
    p_user_id: clientUserId,
  } as never);
  if (error) {
    await serviceSupabase().auth.admin.deleteUser(clientUserId);
    return { error: error.message };
  }

  revalidatePath('/brand-ambassadors');
  revalidatePath('/brand');
  return { error: null, created: { full_name: v.full_name, email: v.email, password } };
}
