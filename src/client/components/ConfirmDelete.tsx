import { Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/client/components/ui/alert-dialog";
import { Button } from "@/client/components/ui/button";

/** A delete button that asks first. */
export function ConfirmDelete({
  title,
  description,
  onConfirm,
  testId,
  compact = false,
}: {
  title: string;
  description: ReactNode;
  onConfirm: () => Promise<void>;
  testId: string;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger
        render={
          compact ? (
            <Button variant="ghost" size="icon-sm" aria-label={title} data-testid={testId} className="text-muted-foreground hover:text-destructive" />
          ) : (
            <Button variant="outline" data-testid={testId} />
          )
        }
      >
        <Trash2 />
        {compact ? null : "Delete"}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            pending={pending}
            data-testid="confirm-delete"
            onClick={async () => {
              setPending(true);
              try {
                await onConfirm();
                setOpen(false);
              } catch (cause) {
                toast.error(cause instanceof Error ? cause.message : "Couldn't delete it.");
              } finally {
                setPending(false);
              }
            }}
          >
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
