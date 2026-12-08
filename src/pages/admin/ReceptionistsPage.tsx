import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Eye, KeyRound, Loader2, UserPlus, Users } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingState } from '@/components/common/LoadingState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { createReceptionistSchema } from '@/schemas';
import { listCashClosings } from '@/services/cashClosingService';
import {
  createReceptionist,
  listReceptionists,
  resetReceptionistPassword,
  toggleReceptionistStatus,
  updateReceptionistProfile,
} from '@/services/receptionistService';
import { listTransactions } from '@/services/transactionService';
import type { CashClosing, Profile, Transaction } from '@/types/database';
import { formatINR, formatISTDate, formatISTDateTime, formatPaymentMethod } from '@/utils/format';

type CreateFormValues = z.infer<typeof createReceptionistSchema>;

export function ReceptionistsPage() {
  const [receptionists, setReceptionists] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  // Detail modal state
  const [selected, setSelected] = useState<Profile | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [recTxs, setRecTxs] = useState<Transaction[]>([]);
  const [recClosings, setRecClosings] = useState<CashClosing[]>([]);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingDetail, setSavingDetail] = useState(false);

  const form = useForm<CreateFormValues>({
    resolver: zodResolver(createReceptionistSchema),
    defaultValues: { full_name: '', email: '', phone: '', password: '' },
  });

  const loadReceptionists = useCallback(async () => {
    setLoading(true);
    try {
      const list = await listReceptionists();
      setReceptionists(list);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load receptionists');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadReceptionists();
  }, [loadReceptionists]);

  const onCreate = async (values: CreateFormValues) => {
    setCreating(true);
    try {
      await createReceptionist(values);
      toast.success(`Receptionist account created for ${values.full_name}`);
      form.reset();
      setCreateOpen(false);
      await loadReceptionists();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create receptionist');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleActive = async (rec: Profile, nextActive: boolean) => {
    setTogglingId(rec.id);
    try {
      await toggleReceptionistStatus(rec.id, nextActive);
      toast.success(
        `${rec.full_name} has been ${nextActive ? 'activated' : 'deactivated'}.`,
      );
      await loadReceptionists();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Status update failed');
    } finally {
      setTogglingId(null);
    }
  };

  const openDetails = async (rec: Profile) => {
    setSelected(rec);
    setEditName(rec.full_name);
    setEditPhone(rec.phone || '');
    setNewPassword('');
    setDetailLoading(true);
    try {
      const [txRes, closingsRes] = await Promise.all([
        listTransactions({ createdBy: rec.id, pageSize: 50 }),
        listCashClosings({ receptionistId: rec.id }),
      ]);
      setRecTxs(txRes.rows);
      setRecClosings(closingsRes);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load staff history');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleSaveProfile = async () => {
    if (!selected) return;
    setSavingDetail(true);
    try {
      const updated = await updateReceptionistProfile(selected.id, editName, editPhone || null);
      setSelected(updated);
      toast.success('Receptionist profile updated');
      await loadReceptionists();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Update failed');
    } finally {
      setSavingDetail(false);
    }
  };

  const handleResetPassword = async () => {
    if (!selected) return;
    if (newPassword.length < 8) {
      toast.error('Password must be at least 8 characters');
      return;
    }
    setSavingDetail(true);
    try {
      await resetReceptionistPassword(selected.id, newPassword);
      setNewPassword('');
      toast.success(`Password reset for ${selected.full_name}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Password reset failed');
    } finally {
      setSavingDetail(false);
    }
  };

  const totalIncome = recTxs
    .filter((t) => t.transaction_type === 'INCOME' && !t.is_deleted)
    .reduce((sum, t) => sum + Number(t.amount), 0);
  const totalExpenses = recTxs
    .filter((t) => t.transaction_type === 'EXPENSE' && !t.is_deleted)
    .reduce((sum, t) => sum + Number(t.amount), 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Users className="h-5 w-5 text-primary" />
            Receptionist Management
          </h2>
          <p className="text-sm text-slate-500">
            Create front-desk accounts securely via Supabase Edge Functions and monitor activity.
          </p>
        </div>

        <Button onClick={() => setCreateOpen(true)}>
          <UserPlus className="h-4 w-4" />
          Add Receptionist
        </Button>
      </div>

      <Card>
        <CardContent className="p-0">
          {loading ? (
            <LoadingState label="Loading receptionists..." />
          ) : receptionists.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="No receptionists added yet"
                description="Create your first receptionist account to allow front-desk income and expense entry."
                action={
                  <Button onClick={() => setCreateOpen(true)}>
                    <UserPlus className="h-4 w-4" />
                    Add Receptionist
                  </Button>
                }
              />
            </div>
          ) : (
            <>
              {/* Mobile Card View (< md) */}
              <div className="divide-y divide-slate-100 md:hidden">
                {receptionists.map((rec) => (
                  <div key={rec.id} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">{rec.full_name}</p>
                        <p className="text-xs text-slate-500 truncate">{rec.email}</p>
                        {rec.phone && <p className="text-xs text-slate-500">{rec.phone}</p>}
                      </div>
                      <Badge variant={rec.is_active ? 'success' : 'secondary'}>
                        {rec.is_active ? 'Active' : 'Disabled'}
                      </Badge>
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <label className="flex items-center gap-2 text-xs text-slate-600">
                        <Switch
                          checked={rec.is_active}
                          disabled={togglingId === rec.id}
                          onCheckedChange={(checked) => handleToggleActive(rec, checked)}
                          aria-label={`Toggle active status for ${rec.full_name}`}
                        />
                        <span>{rec.is_active ? 'Access Enabled' : 'Access Disabled'}</span>
                      </label>
                      <Button size="sm" variant="outline" onClick={() => openDetails(rec)}>
                        <Eye className="h-3.5 w-3.5" /> Inspect
                      </Button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop / Tablet Table View (>= md) */}
              <div className="hidden md:block">
                <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Full Name</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Phone</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Active Access</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead className="text-right">Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {receptionists.map((rec) => (
                  <TableRow key={rec.id}>
                    <TableCell className="font-semibold text-slate-900">{rec.full_name}</TableCell>
                    <TableCell>{rec.email}</TableCell>
                    <TableCell>{rec.phone || '—'}</TableCell>
                    <TableCell>
                      <Badge variant={rec.is_active ? 'success' : 'secondary'}>
                        {rec.is_active ? 'Active' : 'Disabled'}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Switch
                        checked={rec.is_active}
                        disabled={togglingId === rec.id}
                        onCheckedChange={(checked) => handleToggleActive(rec, checked)}
                        aria-label={`Toggle active status for ${rec.full_name}`}
                      />
                    </TableCell>
                    <TableCell className="text-xs text-slate-500 whitespace-nowrap">
                      {formatISTDateTime(rec.created_at)}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" variant="outline" onClick={() => openDetails(rec)}>
                        <Eye className="h-3.5 w-3.5" /> Inspect
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Create Receptionist Modal */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Create Receptionist Account</DialogTitle>
            <DialogDescription>
              Accounts are provisioned via a secure Admin Edge Function with the RECEPTIONIST role.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={form.handleSubmit(onCreate)} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="rec_name">Full Name *</Label>
              <Input id="rec_name" placeholder="e.g. Ananya Verma" {...form.register('full_name')} />
              {form.formState.errors.full_name && (
                <p className="text-xs text-rose-600">{form.formState.errors.full_name.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="rec_email">Email Address *</Label>
              <Input
                id="rec_email"
                type="email"
                placeholder="ananya@yoursalon.in"
                {...form.register('email')}
              />
              {form.formState.errors.email && (
                <p className="text-xs text-rose-600">{form.formState.errors.email.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="rec_phone">Phone Number (Optional)</Label>
              <Input id="rec_phone" placeholder="+91 98765 43210" {...form.register('phone')} />
              {form.formState.errors.phone && (
                <p className="text-xs text-rose-600">{form.formState.errors.phone.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="rec_password">Initial Password (min 8 chars) *</Label>
              <Input id="rec_password" type="password" {...form.register('password')} />
              {form.formState.errors.password && (
                <p className="text-xs text-rose-600">{form.formState.errors.password.message}</p>
              )}
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={creating}>
                {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Create Account'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Receptionist Individual Inspection Modal */}
      <Dialog open={Boolean(selected)} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{selected?.full_name} — Individual Activity</DialogTitle>
            <DialogDescription>{selected?.email}</DialogDescription>
          </DialogHeader>

          {detailLoading ? (
            <LoadingState label="Loading receptionist activity..." />
          ) : (
            <Tabs defaultValue="transactions">
              <TabsList>
                <TabsTrigger value="transactions">Transactions ({recTxs.length})</TabsTrigger>
                <TabsTrigger value="closings">Cash Closings ({recClosings.length})</TabsTrigger>
                <TabsTrigger value="account">Profile & Password</TabsTrigger>
              </TabsList>

              <TabsContent value="transactions" className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3">
                    <p className="text-xs text-emerald-700">Recorded Income (Last 50)</p>
                    <p className="text-lg font-bold text-emerald-900">{formatINR(totalIncome)}</p>
                  </div>
                  <div className="rounded-lg bg-rose-50 border border-rose-200 p-3">
                    <p className="text-xs text-rose-700">Recorded Expenses (Last 50)</p>
                    <p className="text-lg font-bold text-rose-900">{formatINR(totalExpenses)}</p>
                  </div>
                </div>

                {recTxs.length === 0 ? (
                  <EmptyState title="No transactions recorded by this receptionist" />
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>ID</TableHead>
                        <TableHead>Date</TableHead>
                        <TableHead>Type</TableHead>
                        <TableHead>Description</TableHead>
                        <TableHead>Payment</TableHead>
                        <TableHead className="text-right">Amount</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {recTxs.map((tx) => (
                        <TableRow key={tx.id}>
                          <TableCell className="font-mono text-xs">{tx.transaction_number}</TableCell>
                          <TableCell>{formatISTDate(tx.transaction_date)}</TableCell>
                          <TableCell>
                            <Badge variant={tx.transaction_type === 'INCOME' ? 'success' : 'destructive'}>
                              {tx.transaction_type}
                            </Badge>
                          </TableCell>
                          <TableCell className="max-w-[200px] truncate">{tx.description}</TableCell>
                          <TableCell>{formatPaymentMethod(tx.payment_method)}</TableCell>
                          <TableCell className="text-right font-semibold">
                            {formatINR(tx.amount)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </TabsContent>

              <TabsContent value="closings">
                {recClosings.length === 0 ? (
                  <EmptyState title="No cash closings submitted" />
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Date</TableHead>
                        <TableHead>Expected</TableHead>
                        <TableHead>Actual</TableHead>
                        <TableHead>Diff</TableHead>
                        <TableHead>Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {recClosings.map((c) => (
                        <TableRow key={c.id}>
                          <TableCell>{formatISTDate(c.closing_date)}</TableCell>
                          <TableCell>{formatINR(c.expected_closing_cash)}</TableCell>
                          <TableCell>{formatINR(c.actual_cash_available)}</TableCell>
                          <TableCell>{formatINR(c.cash_difference)}</TableCell>
                          <TableCell>
                            <Badge
                              variant={
                                c.status === 'APPROVED'
                                  ? 'success'
                                  : c.status === 'FLAGGED'
                                    ? 'destructive'
                                    : 'warning'
                              }
                            >
                              {c.status}
                            </Badge>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </TabsContent>

              <TabsContent value="account" className="space-y-5">
                <div className="space-y-3 rounded-lg border border-slate-200 p-4">
                  <h4 className="text-sm font-semibold text-slate-900">Edit Staff Details</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label>Full Name</Label>
                      <Input value={editName} onChange={(e) => setEditName(e.target.value)} />
                    </div>
                    <div className="space-y-1">
                      <Label>Phone</Label>
                      <Input value={editPhone} onChange={(e) => setEditPhone(e.target.value)} />
                    </div>
                  </div>
                  <Button size="sm" onClick={handleSaveProfile} disabled={savingDetail}>
                    Save Profile
                  </Button>
                </div>

                <div className="space-y-3 rounded-lg border border-slate-200 p-4">
                  <h4 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                    <KeyRound className="h-4 w-4 text-slate-500" /> Reset Password
                  </h4>
                  <div className="flex flex-wrap items-center gap-3">
                    <Input
                      type="password"
                      placeholder="New password (min 8 characters)"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="max-w-xs"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={handleResetPassword}
                      disabled={savingDetail}
                    >
                      Set Password
                    </Button>
                  </div>
                </div>
              </TabsContent>
            </Tabs>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
