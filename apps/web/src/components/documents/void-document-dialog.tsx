'use client';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from '@gestion-comercial/ui-web';

export interface VoidDocumentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  reasonInputId: string;
  reasonLabel: string;
  reasonPlaceholder: string;
  reason: string;
  onReasonChange: (value: string) => void;
  confirmLabel: string;
  pendingLabel: string;
  isPending: boolean;
  onConfirm: () => void;
  confirmTestId?: string;
}

export function VoidDocumentDialog({
  open,
  onOpenChange,
  title,
  description,
  reasonInputId,
  reasonLabel,
  reasonPlaceholder,
  reason,
  onReasonChange,
  confirmLabel,
  pendingLabel,
  isPending,
  onConfirm,
  confirmTestId,
}: VoidDocumentDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <div className="space-y-2 py-2">
          <Label htmlFor={reasonInputId}>{reasonLabel}</Label>
          <Input
            id={reasonInputId}
            value={reason}
            onChange={(event) => onReasonChange(event.target.value)}
            placeholder={reasonPlaceholder}
            className="min-h-11"
          />
        </div>

        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={isPending}
            className="min-h-11"
          >
            Cancelar
          </Button>
          <Button
            type="button"
            variant="destructive"
            data-testid={confirmTestId}
            onClick={onConfirm}
            disabled={isPending}
            className="min-h-11"
          >
            {isPending ? pendingLabel : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
