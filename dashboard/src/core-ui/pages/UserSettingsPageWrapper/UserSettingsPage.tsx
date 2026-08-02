import React, { useRef, useState, useEffect, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Eye, EyeOff, Trash2, Pencil, X } from 'lucide-react';
import { Card, CardContent } from '@/core-ui/components/atoms/ui/card';
import { Input } from '@/core-ui/components/atoms/ui/input';
import { Label } from '@/core-ui/components/atoms/ui/label';
import { Button } from '@/core-ui/components/atoms/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/core-ui/components/atoms/ui/select';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/core-ui/components/atoms/ui/alert-dialog';
import { useUserStore } from '@/core-api/redux/userStore';
import { useAuthStore } from '@/core-api/redux/authStore';
import { apiFetchInit } from '@/core-api/api/axiosInstance';
import { USER_ROLE_OPTIONS, roleLabel, type UserRole } from '@/core-ui/constants/userRoles';
import { cn } from '@/core-ui/utils/utils';

function initials(first: string, last: string, fallback: string): string {
  const a = (first || '').trim().charAt(0);
  const b = (last || '').trim().charAt(0);
  if (a && b) return (a + b).toUpperCase();
  if (a) return a.toUpperCase();
  const f = (fallback || 'U').trim().charAt(0);
  return f.toUpperCase() || 'U';
}

export function UserSettingsPage() {
  const queryClient = useQueryClient();
  const storeFirst = useUserStore((s) => s.firstName);
  const storeLast = useUserStore((s) => s.lastName);
  const storeEmail = useUserStore((s) => s.email);
  const storeRole = useUserStore((s) => s.role);
  const profileImage = useUserStore((s) => s.profileImageDataUrl);
  const applySavedProfile = useUserStore((s) => s.applySavedProfile);
  const setProfile = useUserStore((s) => s.setProfile);
  const userId = useAuthStore((s) => s.userId);
  const sessionEmail = useAuthStore((s) => s.email);
  const sessionDisplayName = useAuthStore((s) => s.displayName);

  const [firstName, setFirstName] = useState(storeFirst);
  const [lastName, setLastName] = useState(storeLast);
  const [email, setEmail] = useState(storeEmail);
  const [role, setRole] = useState<UserRole>(storeRole);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [viewPhotoOpen, setViewPhotoOpen] = useState(false);
  const [saveError, setSaveError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Load user settings from DB when the logged-in user changes
  useEffect(() => {
    setFirstName('');
    setLastName('');
    setEmail(sessionEmail || '');
    setRole('business_analyst');
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setSaveError('');

    if (!userId) return;

    fetch(`/api/settings/user/${userId}`, apiFetchInit())
      .then((r) => r.json())
      .then((data) => {
        if (data.exists) {
          if (data.firstName) setFirstName(data.firstName);
          if (data.lastName) setLastName(data.lastName);
          if (data.role) setRole(data.role as UserRole);
          if (data.profileImageUrl) setProfile({ profileImageDataUrl: data.profileImageUrl });
          applySavedProfile({
            firstName: data.firstName || sessionDisplayName.split(/\s+/)[0] || '',
            lastName: data.lastName || sessionDisplayName.split(/\s+/).slice(1).join(' ') || '',
            email: sessionEmail || storeEmail,
            role: (data.role as UserRole) || storeRole,
            profileImageDataUrl: data.profileImageUrl || profileImage,
          });
        } else if (sessionEmail) {
          setEmail(sessionEmail);
          const parts = (sessionDisplayName || sessionEmail.split('@')[0] || 'User').split(/\s+/);
          setFirstName(parts[0] || '');
          setLastName(parts.slice(1).join(' ') || '');
        }
      })
      .catch(() => {
        if (sessionEmail) setEmail(sessionEmail);
      });
  }, [userId, sessionEmail, sessionDisplayName]);

  const fullName = useMemo(
    () => `${firstName} ${lastName}`.trim() || sessionDisplayName || 'User',
    [firstName, lastName, sessionDisplayName]
  );

  const handleAvatarClick = () => {
    if (profileImage) {
      setViewPhotoOpen(true);
    } else {
      fileInputRef.current?.click();
    }
  };

  const handleRemovePhoto = () => {
    setProfile({ profileImageDataUrl: null });
    setViewPhotoOpen(false);
  };

  const handleChangePhoto = () => {
    setViewPhotoOpen(false);
    fileInputRef.current?.click();
  };

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      const url = typeof reader.result === 'string' ? reader.result : null;
      if (url) {
        setPreviewUrl(url);
        setPreviewOpen(true);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const confirmPreview = () => {
    if (previewUrl) {
      setProfile({ profileImageDataUrl: previewUrl });
    }
    setPreviewOpen(false);
    setPreviewUrl(null);
  };

  const cancelPreview = () => {
    setPreviewOpen(false);
    setPreviewUrl(null);
  };

  const openSaveConfirm = () => {
    if (newPassword || confirmPassword || currentPassword) {
      if (newPassword !== confirmPassword) {
        return;
      }
    }
    setConfirmOpen(true);
  };

  const performSave = async () => {
    setSaveError('');
    // Save to local store
    applySavedProfile({
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      email: email.trim(),
      role,
      profileImageDataUrl: profileImage,
    });

    // Save to DB if user is logged in
    if (userId) {
      try {
        const res = await fetch(
          `/api/settings/user/${userId}`,
          apiFetchInit({
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              firstName: firstName.trim(),
              lastName: lastName.trim(),
              email: email.trim(),
              role,
              profileImageUrl: profileImage,
              currentPassword: currentPassword || undefined,
              newPassword: newPassword || undefined,
            }),
          }),
        );
        const data = await res.json();
        if (!res.ok) {
          setSaveError(data.message || 'Failed to save settings.');
          setConfirmOpen(false);
          return;
        }
        await queryClient.invalidateQueries({ queryKey: ['/api/executions/access'] });
      } catch {
        setSaveError('Network error. Settings saved locally.');
      }
    }

    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setConfirmOpen(false);
  };

  const passwordMismatch =
    (newPassword || confirmPassword || currentPassword) && newPassword !== confirmPassword;

  return (
    <div className="p-8 max-w-4xl mx-auto animate-in fade-in duration-300">
      <div className="mb-6">
        <h1 className="text-3xl font-bold text-foreground">User Settings</h1>
        <p className="text-sm text-muted-foreground mt-1">Manage your profile and account preferences.</p>
      </div>

      <Card className="border-[#E8B867]/20 bg-card/80 shadow-lg shadow-black/20">
        <CardContent className="p-6 sm:p-8 space-y-8">
          <div className="flex flex-col sm:flex-row sm:items-start gap-6">
            <div className="flex flex-col items-center gap-3">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                aria-hidden
                onChange={onFileChange}
              />
              <div className="relative group">
                <div
                  onClick={handleAvatarClick}
                  className={cn(
                    'h-24 w-24 rounded-full border-2 border-border overflow-hidden shrink-0 cursor-pointer',
                    'bg-muted flex items-center justify-center text-2xl font-semibold text-foreground',
                    'transition-all hover:border-[#E8B867]/60 hover:shadow-md hover:shadow-[#E8B867]/10'
                  )}
                  role="button"
                  tabIndex={0}
                  aria-label="Click to upload profile picture"
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') handleAvatarClick(); }}
                >
                  {profileImage ? (
                    <img src={profileImage} alt="" className="h-full w-full object-cover" />
                  ) : (
                    initials(firstName, lastName, sessionDisplayName)
                  )}
                </div>
              </div>
            </div>
            <div className="flex-1 min-w-0 space-y-1 pt-1">
              <h2 className="text-xl font-bold text-foreground">{fullName}</h2>
              <p className="text-sm text-muted-foreground">{roleLabel(role)}</p>
            </div>
          </div>

          <p className="text-sm font-medium text-foreground">You can make changes to the following fields:</p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="us-first">First Name</Label>
              <Input
                id="us-first"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                className="bg-background/50"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="us-last">Last Name</Label>
              <Input
                id="us-last"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                className="bg-background/50"
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="us-role">Role</Label>
            <Select value={role} onValueChange={(v) => setRole(v as UserRole)}>
              <SelectTrigger id="us-role" className="bg-background/50 w-full sm:max-w-md">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {USER_ROLE_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="us-current-pw">Current Password</Label>
              <div className="relative">
                <Input
                  id="us-current-pw"
                  type={showCurrent ? 'text' : 'password'}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Enter current password"
                  className="bg-background/50 pr-10"
                  autoComplete="current-password"
                />
                <button
                  type="button"
                  tabIndex={-1}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground p-1"
                  onClick={() => setShowCurrent((v) => !v)}
                  aria-label={showCurrent ? 'Hide password' : 'Show password'}
                >
                  {showCurrent ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="us-new-pw">New Password</Label>
              <div className="relative">
                <Input
                  id="us-new-pw"
                  type={showNew ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Leave blank to keep current"
                  className="bg-background/50 pr-10"
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  tabIndex={-1}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground p-1"
                  onClick={() => setShowNew((v) => !v)}
                  aria-label={showNew ? 'Hide password' : 'Show password'}
                >
                  {showNew ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-2 max-w-full sm:max-w-[calc(50%-0.5rem)]">
            <Label htmlFor="us-confirm-pw">Re-enter New Password</Label>
            <div className="relative">
              <Input
                id="us-confirm-pw"
                type={showConfirm ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
                className="bg-background/50 pr-10"
                autoComplete="new-password"
              />
              <button
                type="button"
                tabIndex={-1}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground p-1"
                onClick={() => setShowConfirm((v) => !v)}
                aria-label={showConfirm ? 'Hide password' : 'Show password'}
              >
                {showConfirm ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>
          {passwordMismatch && (
            <p className="text-sm text-destructive">New password and confirmation do not match.</p>
          )}
          {saveError && (
            <p className="text-sm text-destructive">{saveError}</p>
          )}

          <div className="space-y-2">
            <Label htmlFor="us-email">Email</Label>
            <Input
              id="us-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="bg-background/50"
              autoComplete="email"
            />
          </div>

          <div className="flex justify-end pt-2">
            <Button
              type="button"
              className="min-w-[100px] bg-gradient-to-r from-[#E8B867] to-[#C8832A] hover:from-[#D4A854] hover:to-[#B87A28] text-[#0A0A0A] font-semibold shadow-md shadow-[#E8B867]/15"
              onClick={openSaveConfirm}
              disabled={!!passwordMismatch}
            >
              Save
            </Button>
          </div>
        </CardContent>
      </Card>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Save changes?</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to save the changes?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={performSave}
              className="bg-gradient-to-r from-[#E8B867] to-[#C8832A] hover:from-[#D4A854] hover:to-[#B87A28] text-[#0A0A0A] font-semibold"
            >
              Yes, save
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* WhatsApp-style view existing photo popup */}
      {viewPhotoOpen && profileImage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 animate-in fade-in duration-200">
          <div className="relative bg-card rounded-xl shadow-2xl shadow-black/40 border border-border/50 p-4 max-w-sm w-full mx-4 animate-in zoom-in-95 duration-200">
            <button
              type="button"
              onClick={() => setViewPhotoOpen(false)}
              className="absolute top-2 right-2 p-1 rounded-full bg-background/80 hover:bg-accent text-muted-foreground hover:text-foreground transition-colors z-10"
              aria-label="Close"
            >
              <X size={18} />
            </button>
            <p className="text-sm font-medium text-foreground mb-3 text-center">Profile Photo</p>
            <div className="flex justify-center mb-4">
              <div className="h-40 w-40 rounded-full border-2 border-[#E8B867]/40 overflow-hidden shadow-lg">
                <img src={profileImage} alt="Profile" className="h-full w-full object-cover" />
              </div>
            </div>
            <div className="flex items-center justify-center gap-3">
              <Button
                type="button"
                variant="outline"
                onClick={handleChangePhoto}
                className="min-w-[80px] gap-1.5"
              >
                <Pencil size={14} />
                Edit
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={handleRemovePhoto}
                className="min-w-[80px] gap-1.5 hover:bg-destructive/10 hover:text-destructive hover:border-destructive/50"
              >
                <Trash2 size={14} />
                Delete
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* WhatsApp-style new image preview popup */}
      {previewOpen && previewUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 animate-in fade-in duration-200">
          <div className="relative bg-card rounded-xl shadow-2xl shadow-black/40 border border-border/50 p-4 max-w-sm w-full mx-4 animate-in zoom-in-95 duration-200">
            <button
              type="button"
              onClick={cancelPreview}
              className="absolute top-2 right-2 p-1 rounded-full bg-background/80 hover:bg-accent text-muted-foreground hover:text-foreground transition-colors z-10"
              aria-label="Close preview"
            >
              <X size={18} />
            </button>
            <p className="text-sm font-medium text-foreground mb-3 text-center">Profile Photo Preview</p>
            <div className="flex justify-center mb-4">
              <div className="h-40 w-40 rounded-full border-2 border-[#E8B867]/40 overflow-hidden shadow-lg">
                <img src={previewUrl} alt="Preview" className="h-full w-full object-cover" />
              </div>
            </div>
            <div className="flex items-center justify-center gap-3">
              <Button
                type="button"
                variant="outline"
                onClick={cancelPreview}
                className="min-w-[80px]"
              >
                Cancel
              </Button>
              <Button
                type="button"
                onClick={confirmPreview}
                className="min-w-[80px] bg-gradient-to-r from-[#E8B867] to-[#C8832A] hover:from-[#D4A854] hover:to-[#B87A28] text-[#0A0A0A] font-semibold"
              >
                Use Photo
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
