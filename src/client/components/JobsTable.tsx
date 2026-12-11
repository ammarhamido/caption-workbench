import { Link } from "@tanstack/react-router";
import { Badge } from "@/client/components/ui/badge";
import {
  Table,
  TableBody,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/client/components/ui/table";
import { STATUS_LABELS, TOOL_LABELS, formatDate } from "@/client/lib/format";

interface Row {
  id: string;
  tool: keyof typeof TOOL_LABELS;
  status: keyof typeof STATUS_LABELS;
  createdAt: string;
  inputNames: string[];
}

export function StatusBadge({ status }: { status: keyof typeof STATUS_LABELS }) {
  return (
    <Badge variant={status === "failed" ? "destructive" : status === "partial" ? "outline" : "secondary"}>
      {STATUS_LABELS[status]}
    </Badge>
  );
}

export function filesLabel(names: string[]): string {
  if (names.length === 0) return "";
  return names.length === 1 ? names[0]! : `${names[0]} and ${names.length - 1} more`;
}

/** The member's jobs; each row opens its job. */
export function JobsTable({ jobs }: { jobs: Row[] }) {
  return (
    <TableCard>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Files</TableHead>
            <TableHead>Tool</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="hidden sm:table-cell">Created</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {jobs.map((job) => (
            <TableRow key={job.id} data-testid="job-row" className="relative">
              <TableCell className="max-w-48 truncate font-medium sm:max-w-72">
                <Link to="/jobs/$jobId" params={{ jobId: job.id }} className="after:absolute after:inset-0">
                  {filesLabel(job.inputNames)}
                </Link>
              </TableCell>
              <TableCell>{TOOL_LABELS[job.tool]}</TableCell>
              <TableCell>
                <StatusBadge status={job.status} />
              </TableCell>
              <TableCell className="hidden text-muted-foreground sm:table-cell">{formatDate(job.createdAt)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableCard>
  );
}
