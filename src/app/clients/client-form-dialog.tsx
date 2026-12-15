"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiClientError } from "@/lib/api-client";
import type { ClientDto } from "@/lib/directory-types";
import { useLocale } from "@/components/locale-provider";

interface ClientFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Existing client for full edit; undefined for quick add. */
  client?: ClientDto;
  onSaved: (client: ClientDto) => void;
}

interface FormState {
  name: string;
  contactPerson: string;
  email: string;
  phone: string;
  address: string;
  taxId: string;
  notes: string;
}

const EMPTY_FORM: FormState = {
  name: "",
  contactPerson: "",
  email: "",
  phone: "",
  address: "",
  taxId: "",
  notes: "",
};

function toFormState(client?: ClientDto): FormState {
  if (!client) return EMPTY_FORM;
  return {
    name: client.name,
    contactPerson: client.contactPerson ?? "",
    email: client.email ?? "",
    phone: client.phone ?? "",
    address: client.address ?? "",
    taxId: client.taxId ?? "",
    notes: client.notes ?? "",
  };
}

function toPayload(form: FormState) {
  return {
    name: form.name,
    contactPerson: form.contactPerson,
    email: form.email,
    phone: form.phone,
    address: form.address,
    taxId: form.taxId,
    notes: form.notes,
  };
}

/**
 * Quick add opens with only the name visible; the remaining fields are
 * disclosed so the fast path stays fast while full editing stays possible.
 */
export function ClientFormDialog({ open, onOpenChange, client, onSaved }: ClientFormDialogProps) {
  const { t } = useLocale();
  const isEdit = Boolean(client);
  const [form, setForm] = useState<FormState>(() => toFormState(client));
  const [showAllFields, setShowAllFields] = useState(isEdit);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const set = (field: keyof FormState) => (value: string) =>
    setForm((prev) => ({ ...prev, [field]: value }));

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setFieldError(null);
    setSubmitError(null);

    if (!form.name.trim()) {
      setFieldError(t.clients.nameRequired);
      return;
    }

    setSaving(true);
    try {
      const saved = isEdit
        ? api.patch<{ client: ClientDto }>(`/api/clients/${client!.id}`, toPayload(form))
        : api.post<{ client: ClientDto }>("/api/clients", toPayload(form));
      const { client: savedClient } = await saved;
      onSaved(savedClient);
      onOpenChange(false);
      setForm(EMPTY_FORM);
      setShowAllFields(false);
    } catch (error) {
      setSubmitError(
        error instanceof ApiClientError ? error.message : t.errors.generic
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) {
          setForm(toFormState(client));
          setFieldError(null);
          setSubmitError(null);
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{isEdit ? t.clients.editClient : t.clients.addClient}</DialogTitle>
          {!isEdit && <DialogDescription>{t.clients.onlyNameRequired}</DialogDescription>}
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div className="space-y-2">
            <Label htmlFor="client-name">{t.clients.name} *</Label>
            <Input
              id="client-name"
              className="h-11"
              value={form.name}
              onChange={(event) => set("name")(event.target.value)}
              aria-invalid={Boolean(fieldError)}
              autoFocus
            />
            {fieldError && <p className="text-sm text-destructive">{fieldError}</p>}
          </div>

          {showAllFields ? (
            <>
              <div className="space-y-2">
                <Label htmlFor="client-contact">{t.clients.contactPerson}</Label>
                <Input
                  id="client-contact"
                  className="h-11"
                  value={form.contactPerson}
                  onChange={(event) => set("contactPerson")(event.target.value)}
                />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="client-email">{t.clients.email}</Label>
                  <Input
                    id="client-email"
                    type="email"
                    className="h-11"
                    value={form.email}
                    onChange={(event) => set("email")(event.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="client-phone">{t.clients.phone}</Label>
                  <Input
                    id="client-phone"
                    type="tel"
                    className="h-11"
                    value={form.phone}
                    onChange={(event) => set("phone")(event.target.value)}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="client-address">{t.clients.address}</Label>
                <Input
                  id="client-address"
                  className="h-11"
                  value={form.address}
                  onChange={(event) => set("address")(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="client-taxid">{t.clients.taxId}</Label>
                <Input
                  id="client-taxid"
                  className="h-11"
                  value={form.taxId}
                  onChange={(event) => set("taxId")(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="client-notes">{t.clients.notes}</Label>
                <Textarea
                  id="client-notes"
                  value={form.notes}
                  onChange={(event) => set("notes")(event.target.value)}
                />
              </div>
            </>
          ) : (
            <Button type="button" variant="ghost" className="h-11" onClick={() => setShowAllFields(true)}>
              + {t.clients.contactPerson}, {t.clients.email}, {t.clients.phone}…
            </Button>
          )}

          {submitError && <p className="text-sm text-destructive">{submitError}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" className="h-11" onClick={() => onOpenChange(false)}>
              {t.common.cancel}
            </Button>
            <Button type="submit" className="h-11" disabled={saving}>
              {saving ? t.common.loading : t.common.save}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
