import { Link, useNavigate } from "react-router-dom";
import { useToast } from "@/shared/contexts/ToastContext";
import { useAuth } from "@/shared/contexts/AuthContext";
import { apiFetch } from "@/utils/api";
import { MessageSquare } from "lucide-react";
import React, { useMemo, useState } from "react";
import { Activity, AlertTriangle, Cog, RefreshCw, Search } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Input,
  Select,
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/ui/index";
import type { SelectOptionItem } from "./types";

interface FloorRequestTabProps {
  frTitle: string;
  onFrTitleChange: (value: string) => void;
  frQty: string;
  onFrQtyChange: (value: string) => void;
  isSubmittingFr: boolean;
  onSubmitFloorRequest: (e: React.FormEvent) => void;
  requests: any[];
  supervisor: boolean;
  closingFrId: string | null;
  onCloseFloorRequest: (id: string) => void;
  onRefresh: () => void;
  loadingDashboard: boolean;
}

export function FloorRequestTab(p: FloorRequestTabProps) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { showToast } = useToast();
  const [opening, setOpening] = useState<string | null>(null);
  async function contact(note: any) {
    if (opening) return;
    setOpening(note.id);
    try {
      const result = await apiFetch(
        "/api/chat/threads",
        {
          method: "POST",
          body: JSON.stringify({ is_group: false, participants: [note.requested_by] }),
        },
        user?.username,
      );
      if (!result.ok || !result.data?.id)
        throw new Error("Unable to open the operator conversation.");
      const draft = `Shop Floor · ${note.request_code}\n${note.item_name || note.title} × ${note.qty_required}${note.project_name ? "\nProject: " + note.project_name : ""}`;
      navigate("/team?tab=messages", {
        state: { floorDraft: { id: result.data.id, draft, owner: user?.username } },
      });
    } catch {
      showToast("Could not open chat. Check your connection and try again.", "error");
    } finally {
      setOpening(null);
    }
  }
  return (
    <div className="space-y-4 min-w-0">
      <Card className="p-5">
        <h2 className="text-base font-bold">Note to supervisor</h2>
        <p className="text-sm text-stone-500 mt-1">
          For information only. Use{" "}
          <Link className="underline font-semibold" to="/general-requests">
            General Request
          </Link>{" "}
          for procurement.
        </p>
        <form
          onSubmit={p.onSubmitFloorRequest}
          className="mt-4 grid sm:grid-cols-[minmax(0,1fr)_8rem_auto] gap-3 items-end"
        >
          <Input
            label="Item name"
            maxLength={160}
            required
            value={p.frTitle}
            onChange={(e) => p.onFrTitleChange(e.target.value)}
          />
          <Input
            label="Quantity"
            type="number"
            min={1}
            step={1}
            required
            value={p.frQty}
            onChange={(e) => p.onFrQtyChange(e.target.value)}
          />
          <Button type="submit" isLoading={p.isSubmittingFr}>
            Send note
          </Button>
        </form>
      </Card>
      <Card className="p-5 min-w-0">
        <div className="flex items-center justify-between">
          <h2 className="font-bold">Floor notes</h2>
          <Button
            variant="secondary"
            size="icon-sm"
            onClick={p.onRefresh}
            disabled={p.loadingDashboard}
            title="Refresh notes"
            aria-label="Refresh notes"
          >
            <RefreshCw className="size-4" />
          </Button>
        </div>
        {!p.requests.length && <p className="py-5 text-sm text-stone-500">No notes yet.</p>}
        {p.requests.map((r) => (
          <div
            key={r.id}
            className="flex items-center flex-wrap gap-3 border-t mt-3 pt-3 border-stone-100"
          >
            <div className="flex-1 min-w-32 break-words">
              <p className="font-semibold">
                {r.item_name || r.title} × {r.qty_required ?? "—"}
              </p>
              <p className="text-xs text-stone-500">
                {[r.request_code, r.requested_by, r.project_name, r.created_at]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {r.description && <p className="text-sm">{r.description}</p>}
            </div>
            <span className="text-xs font-medium">{r.status}</span>
            {p.supervisor && r.requested_by && r.requested_by !== user?.username && (
              <Button
                variant="secondary"
                size="icon-sm"
                title={`Message ${r.requested_by}`}
                aria-label={`Message ${r.requested_by}`}
                disabled={!!opening}
                onClick={() => contact(r)}
              >
                <MessageSquare className="size-4" />
              </Button>
            )}
            {((p.supervisor && r.type === "NOTE" && r.status !== "CLOSED") ||
              r.status === "FULFILLED") && (
              <Button
                variant="secondary"
                size="xs"
                isLoading={p.closingFrId === r.id}
                onClick={() => p.onCloseFloorRequest(r.id)}
              >
                Close
              </Button>
            )}
          </div>
        ))}
      </Card>
    </div>
  );
}

interface FleetStatusTabProps {
  machines: any[];
  onReportBreakdown: (machineId: string) => void;
}

export function FleetStatusTab({ machines, onReportBreakdown }: FleetStatusTabProps) {
  const [fleetSearch, setFleetSearch] = useState("");
  const [fleetStatusFilter, setFleetStatusFilter] = useState("ALL");

  const filteredMachines = useMemo(() => {
    const q = fleetSearch.trim().toLowerCase();
    return machines.filter((m) => {
      const status = m.operational_status || "AVAILABLE";
      if (fleetStatusFilter !== "ALL" && status !== fleetStatusFilter) return false;
      if (!q) return true;
      return (
        String(m.item_code || "")
          .toLowerCase()
          .includes(q) ||
        String(m.name || "")
          .toLowerCase()
          .includes(q) ||
        String(m.machine_category || "")
          .toLowerCase()
          .includes(q)
      );
    });
  }, [machines, fleetSearch, fleetStatusFilter]);

  return (
    <Card padding="lg" className="space-y-4">
      <CardHeader
        title="Machine Fleet"
        subtitle="Real-time readiness and breakdown reporting"
        icon={<Activity />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Input
              leftIcon={<Search />}
              placeholder="Search code or machine..."
              value={fleetSearch}
              onChange={(e) => setFleetSearch(e.target.value)}
              wrapperClassName="w-48 sm:w-60"
            />
            <Select
              value={fleetStatusFilter}
              onChange={(e) => setFleetStatusFilter(e.target.value)}
              wrapperClassName="w-36 sm:w-44"
              options={[
                { value: "ALL", label: "All Statuses" },
                { value: "AVAILABLE", label: "Available" },
                { value: "IN_USE", label: "In Use" },
                { value: "BROKEN", label: "Broken / Halted" },
              ]}
            />
          </div>
        }
      />

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Asset Code</TableHead>
            <TableHead>Machine / Equipment Name</TableHead>
            <TableHead>Category</TableHead>
            <TableHead>Operational Status</TableHead>
            <TableHead className="text-right">Quick Action</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {filteredMachines.length === 0 ? (
            <TableEmpty
              colSpan={5}
              message="No machines match the current filter."
              icon={<Cog />}
            />
          ) : (
            filteredMachines.map((m) => {
              const status = m.operational_status || "AVAILABLE";
              const isBroken = status === "BROKEN";
              const isInUse = status === "IN_USE";
              const badgeVariant = isBroken ? "danger" : isInUse ? "info" : "success";

              return (
                <TableRow key={m.id}>
                  <TableCell className="font-mono tabular-nums font-bold text-stone-900 whitespace-nowrap">
                    {m.item_code || "MCH"}
                  </TableCell>
                  <TableCell className="font-bold text-stone-900">{m.name}</TableCell>
                  <TableCell className="text-xs text-stone-600 uppercase font-semibold">
                    {m.machine_category || "GENERAL"}
                  </TableCell>
                  <TableCell>
                    <Badge variant={badgeVariant} size="sm" dot>
                      {status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    {!isBroken ? (
                      <Button
                        variant="danger_soft"
                        size="xs"
                        leftIcon={<AlertTriangle />}
                        onClick={() => onReportBreakdown(String(m.id))}
                      >
                        Report Breakdown
                      </Button>
                    ) : (
                      <Badge variant="danger" size="sm">
                        Locked Down
                      </Badge>
                    )}
                  </TableCell>
                </TableRow>
              );
            })
          )}
        </TableBody>
      </Table>
    </Card>
  );
}
