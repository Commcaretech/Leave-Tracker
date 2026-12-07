"use client";
import { useState, type FormEvent } from "react";
import { AlertTriangle, Pencil, Trash2 } from "lucide-react";
import type { Workspace } from "@/lib/contracts";
import { canEditLeave, displayDate, durationLabels, durations, timeText, type LeaveRow, type Shift } from "@/lib/domain";
import { tracker, useResource } from "./client";
import { Button, CategoryBadge, ErrorMessage, InputField, Modal, StatusBadge, inputValue } from "./ui";

export type LeaveSelection = { start?: string; end?: string; staff?: string; record?: LeaveRow };
export type LeaveActions = { add: (selection?: LeaveSelection) => void; view: (entryId: string) => void; canAdd: boolean };
export const durationText = (entry: LeaveRow) => entry.duration_type === "custom" ? timeText(entry.start_minute) + "–" + timeText(entry.end_minute) : durationLabels[entry.duration_type];
export const dayCount = (days: number) => days + (days === 1 ? " day" : " days");

type Preview = { warnings: Shift[]; days: number };

export function LeaveForm({ workspace, selection, onClose, onSaved }: { workspace: Workspace; selection: LeaveSelection; onClose: () => void; onSaved: (message: string) => void }) {
  const record = selection.record;
  const [start, setStart] = useState(record?.start_date ?? selection.start ?? workspace.today);
  const [end, setEnd] = useState(record?.end_date ?? selection.end ?? start);
  const [duration, setDuration] = useState(record?.duration_type ?? "full");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<{ preview: Preview; body: unknown }>();
  const people = workspace.people.filter(person => person.active && canEditLeave(workspace.actor, person));
  const staff = record?.staff_id ?? selection.staff ?? (workspace.actor.role === "staff" ? workspace.actor.staff_id : people[0]?.id);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const body = {
      id: record?.id, revision: record?.revision, staff_id: workspace.actor.role === "staff" ? workspace.actor.staff_id : inputValue(fields, "staff_id"),
      leave_type_id: inputValue(fields, "leave_type_id"), start_date: start, end_date: duration === "full" ? inputValue(fields, "end_date") : start,
      duration_type: duration, start_time: inputValue(fields, "start_time"), end_time: inputValue(fields, "end_time"),
      public_remarks: inputValue(fields, "public_remarks"), private_reason: inputValue(fields, "private_reason"),
    };
    if (body.end_date < start) { setError("The end date must be on or after the start date."); return; }
    if (duration === "custom" && body.end_time <= body.start_time) { setError("The end time must be later than the start time."); return; }
    setBusy(true);
    setError("");
    try {
      const preview = await tracker<Preview>("leave-preview", body);
      setReview({ preview, body });
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  async function save() {
    if (!review || busy) return;
    setBusy(true);
    setError("");
    try {
      await tracker("leave", review.body);
      onSaved(record ? "Leave updated." : "Leave added.");
    } catch (error) { setError((error as Error).message); setReview(undefined); }
    finally { setBusy(false); }
  }
  return <Modal title={record ? "Edit leave" : "Add leave"} description="Record leave, remote work or other out-of-office time." onClose={() => { if (!busy) onClose(); }}>
    <form className={review ? "form-grid hidden" : "form-grid"} onSubmit={submit}>
      <InputField label="Staff member" wide><select name="staff_id" required defaultValue={staff ?? ""} disabled={workspace.actor.role === "staff"}>
        <option value="" disabled>Select staff</option>
        {people.map(person => <option key={person.id} value={person.id}>{person.full_name} · {person.team}</option>)}
      </select></InputField>
      <InputField label="Leave category"><select name="leave_type_id" required defaultValue={record?.leave_type_id ?? ""}>
        <option value="" disabled>Select a category</option>
        {workspace.categories.filter(category => category.active).map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
      </select></InputField>
      <InputField label="Duration"><select value={duration} onChange={event => setDuration(event.target.value as typeof duration)}>
        {durations.map(value => <option key={value} value={value}>{value === "am" ? "Half day (AM)" : value === "pm" ? "Half day (PM)" : durationLabels[value]}</option>)}
      </select></InputField>
      <InputField label="Start date"><input name="start_date" type="date" required value={start} onChange={event => {
        const value = event.target.value;
        if (end === start || end < value) setEnd(value);
        setStart(value);
      }} /></InputField>
      <InputField label="End date"><input name="end_date" type="date" min={start} required disabled={duration !== "full"}
        value={duration === "full" ? end : start} onChange={event => setEnd(event.target.value)} /></InputField>
      {duration === "custom" && <>
        <InputField label="Start time"><input name="start_time" type="time" required defaultValue={record?.duration_type === "custom" ? timeText(record.start_minute) : ""} /></InputField>
        <InputField label="End time"><input name="end_time" type="time" required defaultValue={record?.duration_type === "custom" ? timeText(record.end_minute) : ""} /></InputField>
      </>}
      <InputField label="Public remarks (optional)" wide><textarea name="public_remarks" defaultValue={record?.public_remarks ?? ""} maxLength={600} rows={2} /></InputField>
      <InputField label="Private remarks (optional)" wide><textarea name="private_reason" defaultValue={record?.private_reason ?? ""} maxLength={1500} rows={2} aria-describedby="private-hint" />
        <small id="private-hint">Visible to the staff member, administrators and assigned managers. Keep medical details out of this field.</small></InputField>
      <div className="wide"><ErrorMessage message={error} /></div>
      <div className="modal-actions wide"><Button type="button" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="primary" disabled={busy || people.length === 0}>{busy ? "Checking…" : "Review leave"}</Button></div>
    </form>
    {review && <div className="review">
      <strong>{dayCount(review.preview.days)} recorded</strong>
      {review.preview.warnings.length ? <>
        <p className="warning-line"><AlertTriangle size={18} /> Staffing warnings for the proposed dates</p>
        <ul className="warning-list">{review.preview.warnings.slice(0, 12).map(shift => <li key={shift.date + shift.team_id + shift.period}>
          {displayDate(shift.date, workspace.settings.dateFormat)} · {shift.period} · {shift.onsite} on-site <StatusBadge status={shift.status} />
        </li>)}</ul>
        {review.preview.warnings.length > 12 && <p className="muted">{review.preview.warnings.length - 12} additional affected shifts</p>}
      </> : <p className="muted">No staffing warnings for the selected dates.</p>}
      <ErrorMessage message={error} />
      <div className="modal-actions"><Button onClick={() => setReview(undefined)} disabled={busy}>Back</Button>
        <Button variant="primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save Leave"}</Button></div>
    </div>}
  </Modal>;
}

export function LeaveDetail({ id, workspace, onClose, onEdit, onDeleted }: { id: string; workspace: Workspace; onClose: () => void; onEdit: (row: LeaveRow) => void; onDeleted: (message: string) => void }) {
  const result = useResource<LeaveRow>("/api/tracker/detail?id=" + encodeURIComponent(id));
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const entry = result?.data;
  const date = (value: string) => displayDate(value, workspace.settings.dateFormat);
  async function remove() {
    setBusy(true);
    try { await tracker("leave-delete", { id }); onDeleted("Leave removed."); }
    catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  return <Modal title={confirm ? "Delete this leave entry?" : entry?.full_name ?? "Leave details"}
    description={entry ? entry.centre + " · " + entry.team : "Staff availability record"} onClose={() => { if (!busy) onClose(); }}>
    <ErrorMessage message={result?.error ?? error} />
    {!result && <p className="loading" role="status">Loading leave details…</p>}
    {entry && (confirm ? <><p>This entry will disappear from active schedules.</p><div className="modal-actions">
      <Button onClick={() => setConfirm(false)} disabled={busy}>Cancel</Button>
      <Button variant="danger" onClick={remove} disabled={busy}>{busy ? "Deleting…" : "Delete leave"}</Button></div></> : <>
      <CategoryBadge label={entry.category} colour={entry.colour} />
      <dl className="detail-grid">
        <div><dt>Start date</dt><dd>{date(entry.start_date)}</dd></div><div><dt>End date</dt><dd>{date(entry.end_date)}</dd></div>
        <div><dt>Duration</dt><dd>{durationText(entry)} · {dayCount(entry.days)}</dd></div>
        <div><dt>Expected return</dt><dd>{date(entry.expected_return)}</dd></div>
        {entry.public_remarks && <div className="wide"><dt>Public remarks</dt><dd>{entry.public_remarks}</dd></div>}
        {entry.private_reason && <div className="wide"><dt>Private remarks</dt><dd>{entry.private_reason}</dd></div>}
      </dl>
      <div className="modal-actions">
        {entry.editable && <><Button variant="ghost" className="danger-text" onClick={() => setConfirm(true)}><Trash2 size={16} /> Delete</Button>
          <Button variant="primary" onClick={() => onEdit(entry)}><Pencil size={16} /> Edit leave</Button></>}
        {!entry.editable && <Button onClick={onClose}>Close</Button>}
      </div>
    </>)}
  </Modal>;
}
