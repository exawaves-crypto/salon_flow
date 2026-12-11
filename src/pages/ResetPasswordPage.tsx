import { useEffect } from 'react';
import { ShieldAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import { LovelySalonLogo, LovelySalonWordmark } from '@/components/common/LovelySalonLogo';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export function ResetPasswordPage() {
  useEffect(() => {
    document.title = 'SalonFlow ERP';
  }, []);

  return (
    <div className="min-h-[100dvh] flex items-center justify-center bg-gradient-to-br from-white via-[#FCF9F0] to-[#F8EDCA] p-4 sm:p-6">
      <Card className="w-full max-w-[440px] overflow-hidden rounded-2xl border-[#E5D5AA] shadow-xl shadow-amber-950/10">
        <div className="h-1.5 w-full bg-gradient-to-r from-[#B88416] via-[#F4D56B] to-[#B88416]" />
        <CardHeader className="text-center">
          <div className="mx-auto mb-2 flex flex-col items-center gap-2">
            <LovelySalonLogo size="lg" />
            <LovelySalonWordmark size="sm" />
          </div>
          <CardTitle>In-App Password Management</CardTitle>
          <CardDescription>
            Email recovery links are disabled for SalonFlow ERP security.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-950">
            <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
            <p className="text-xs sm:text-sm">
              Sign in and use <strong>Account &amp; Security</strong> (or <strong>Settings</strong> for Admin) to update your password in-app, or ask your Administrator to set a temporary password in <strong>Staff Directory</strong>.
            </p>
          </div>
          <Button className="w-full h-11 sm:h-10" asChild>
            <Link to="/login">Go to Login</Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
