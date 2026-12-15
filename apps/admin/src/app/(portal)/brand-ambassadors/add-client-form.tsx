'use client';

import { useActionState } from 'react';
import { addClientAction, type AddClientState } from './client-actions';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';

const initialState: AddClientState = { error: null };

export function AddClientForm() {
  const [state, formAction, pending] = useActionState(addClientAction, initialState);

  return (
    <Card>
      <CardHeader
        title="Add a client representative"
        description="Creates an approved brand-stakeholder account for the client dashboard. They will only see campaign analytics, not BA personal details."
      />
      <CardBody className="space-y-3">
        {state.created ? (
          <div className="space-y-3">
            <p className="text-sm text-ok" role="status">
              {state.created.full_name} added successfully.
            </p>
            <ul className="list-disc space-y-1.5 pl-5 text-sm">
              <li>
                Login email: <code className="text-charcoal">{state.created.email}</code>
              </li>
              <li>
                Password: <code className="text-charcoal">{state.created.password}</code>
              </li>
            </ul>
            <p className="text-xs text-muted">
              Share these credentials securely. The password is shown once.
            </p>
          </div>
        ) : (
          <form action={formAction} className="space-y-3">
            <div>
              <Label htmlFor="client-name">Full name</Label>
              <Input
                id="client-name"
                name="full_name"
                placeholder="Stakeholder full name"
                required
              />
            </div>
            <div>
              <Label htmlFor="client-email">Email address</Label>
              <Input
                id="client-email"
                name="email"
                type="email"
                placeholder="name@company.com"
                autoComplete="email"
                required
              />
            </div>
            <div>
              <Label htmlFor="client-phone">Mobile number</Label>
              <Input
                id="client-phone"
                name="phone"
                placeholder="+234 803 123 4567"
                inputMode="tel"
                required
              />
            </div>
            {state.error ? (
              <p
                role="alert"
                className="rounded-lg bg-bad/10 px-3 py-2 text-sm font-medium text-bad"
              >
                {state.error}
              </p>
            ) : null}
            <Button type="submit" disabled={pending} className="w-full">
              {pending ? 'Adding client…' : 'Add client representative'}
            </Button>
          </form>
        )}
      </CardBody>
    </Card>
  );
}
