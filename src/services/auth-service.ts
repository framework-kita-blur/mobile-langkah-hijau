import { ApiError, apiRequest } from '@/lib/api';
import { clearToken, setStoredUser, setToken } from '@/lib/token-storage';
import type { User } from '@/types/user';

type AuthResponse = {
  token: string;
  user: {
    user_id: string;
    name: string;
    email: string;
    role: 'Web' | 'Mobile';
    student_profile: { npm: string; faculty: string; user_id: string } | null;
  };
};

async function persistAuth(data: AuthResponse): Promise<User> {
  if (!data?.token || !data.user) {
    throw new ApiError('Respons server tidak dikenali. Coba lagi nanti.');
  }

  if (data.user.role !== 'Mobile') {
    throw new ApiError('Akun ini tidak dapat digunakan di aplikasi mobile.', 403);
  }

  const user: User = {
    id: data.user.user_id,
    name: data.user.name,
    email: data.user.email,
    npm: data.user.student_profile?.npm ?? '',
    faculty: data.user.student_profile?.faculty ?? '',
  };

  await setToken(data.token);
  await setStoredUser(user);
  return user;
}

export async function signIn(email: string, password: string): Promise<User> {
  const data = await apiRequest<AuthResponse>('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  return persistAuth(data);
}

export async function signUp(
  fullName: string,
  email: string,
  password: string,
  npm: string,
  faculty: string,
): Promise<User> {
  const data = await apiRequest<AuthResponse>('/api/auth/register', {
    method: 'POST',
    body: { name: fullName, email, password, npm, faculty },
  });
  return persistAuth(data);
}

export async function signOut(): Promise<void> {
  await clearToken();
}

export async function changePassword(oldPassword: string, newPassword: string): Promise<void> {
  await apiRequest<{ success: boolean; message: string }>('/api/auth/password', {
    method: 'PUT',
    auth: true,
    body: { old_password: oldPassword, new_password: newPassword },
  });
}
