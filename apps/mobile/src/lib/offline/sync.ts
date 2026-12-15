import * as FileSystem from 'expo-file-system/legacy';
import { supabase } from '../supabase';
import { uploadUriWithRetry } from '../photos';
import { classifySyncError } from './errors';
import {
  markDone,
  markRetry,
  markTerminal,
  pendingOps,
  pruneDone,
  setSyncing,
  type QueuedOperation,
} from './db';

export type SyncEvent =
  | { kind: 'start' | 'idle' }
  | { kind: 'op_done'; operation: string }
  | { kind: 'op_failed'; operation: string; message: string }
  | { kind: 'auth_required'; message: string };
let flushing = false;

export async function flushQueue(onEvent?: (event: SyncEvent) => void): Promise<void> {
  if (flushing) return;
  flushing = true;
  onEvent?.({ kind: 'start' });
  try {
    for (const operation of await pendingOps()) {
      await setSyncing(operation.id);
      try {
        for (const attachment of operation.attachments) {
          await uploadUriWithRetry(
            attachment.bucket,
            attachment.remotePath,
            attachment.localUri,
            attachment.mimeType,
          );
        }
        await runOperation(operation);
        await markDone(operation.id);
        for (const attachment of operation.attachments)
          await FileSystem.deleteAsync(attachment.localUri, { idempotent: true });
        onEvent?.({ kind: 'op_done', operation: operation.operation });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const disposition = classifySyncError(error);
        if (disposition === 'terminal') {
          await markTerminal(operation.id, message);
          onEvent?.({ kind: 'op_failed', operation: operation.operation, message });
          continue;
        }
        await markRetry(operation.id, operation.attempts + 1, message);
        if (disposition === 'auth') onEvent?.({ kind: 'auth_required', message });
        break;
      }
    }
    await pruneDone();
    onEvent?.({ kind: 'idle' });
  } finally {
    flushing = false;
  }
}

async function runOperation(operation: QueuedOperation): Promise<void> {
  let rpc: string;
  switch (operation.operation) {
    case 'checkin':
      rpc = 'ba_checkin';
      break;
    case 'checkout':
      rpc = 'ba_checkout';
      break;
    case 'sale':
      rpc = 'ba_record_sale';
      break;
    case 'update_sale':
      rpc = 'ba_update_sale';
      break;
    case 'delete_sale':
      rpc = 'ba_delete_sale';
      break;
    case 'sick_leave':
      rpc = 'ba_mark_sick_leave';
      break;
    case 'leave_request':
      rpc = 'ba_submit_leave_request';
      break;
    case 'create_school':
      rpc = 'ba_create_school';
      break;
    case 'start_school_visit':
      rpc = 'ba_start_school_visit';
      break;
    case 'record_visit_outcome':
      rpc = 'ba_record_visit_outcome';
      break;
    case 'submit_booklist_document':
      rpc = 'ba_submit_booklist_document';
      break;
    case 'mark_pending_school_approval':
      rpc = 'ba_mark_pending_school_approval';
      break;
    case 'confirm_copies':
      rpc = 'ba_confirm_copies';
      break;
    case 'submit_stamped_copy':
      rpc = 'ba_submit_stamped_copy';
      break;
    case 'record_stock_snapshot':
      rpc = 'record_stock_snapshot';
      break;
  }
  const { data, error } = await supabase.rpc(rpc as never, operation.payload as never);
  if (error) throw error;
  const result = data as unknown as { status?: string } | null;
  if (result?.status && result.status !== 'ok')
    throw new Error(`Unexpected sync result (${result.status})`);
}
