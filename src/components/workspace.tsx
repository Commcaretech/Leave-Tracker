"use client";
import { Suspense, useEffect, useState, type MouseEvent } from "react";
import { CalendarDays, CalendarRange, ChevronDown, ClipboardList, Clock3, LayoutDashboard, LogOut, Menu, Moon, PanelLeftClose, PanelLeftOpen, Plus, Settings as SettingsIcon, Shield, Sun, UsersRound, X } from "lucide-react";
import type { DashboardData, PageName, UsersData, Workspace } from "@/lib/contracts";
import { canAddLeave, displayDate, roleLabels, shortDay, type AccountRow, type Staff } from "@/lib/domain";
import { EditForm, LocationEditor, RemoveDialog, StaffAssignmentEditor, StaffEditor, StaffPage, UserEditor, UsersPage, type Removal } from "./admin";
import { navigateAfterAuth, request, tracker, useResource } from "./client";
import { LeaveDetail, LeaveForm, type LeaveSelection } from "./leave";
import { Dashboard, Records } from "./overview";
import { CalendarPage, preloadCalendar } from "./calendar";
import { AvailabilityPage } from "./schedule";
import { SettingsPage } from "./settings";
import { Brand, Button, ErrorMessage, InputField, Modal, inputValue } from "./ui";

const navigation = [
  { key: "dashboard", title: "Dashboard", description: "Staff availability and upcoming absences at a glance.", icon: LayoutDashboard, group: "Workspace" },
  { key: "calendar", title: "Leave Calendar", description: "See leave, remote work and out-of-office time across the organisation.", icon: CalendarDays, group: "Workspace" },
  { key: "availability", title: "Staff Availability", description: "Compare schedules and on-site coverage by team and date.", icon: CalendarRange, group: "Workspace" },
  { key: "my-leave", title: "My Leave", description: "View and manage the leave and out-of-office time linked to your profile.", icon: Clock3, group: "Workspace" },
  { key: "records", title: "Leave Records", description: "Search, review and export scheduled and historical leave.", icon: ClipboardList, group: "Management" },
  { key: "staff", title: "Staff Management", description: "Manage centres, staff assignments and working schedules.", icon: UsersRound, group: "Management" },
  { key: "users", title: "User Management", description: "Manage login accounts, roles and team access.", icon: Shield, group: "Management" },
  { key: "settings", title: "Settings", description: "Configure the organisation, calendar, categories and staffing rules.", icon: SettingsIcon, group: "Management" },
] as const;

type Dialog = { kind: "leave"; selection: LeaveSelection } | { kind: "detail"; id: string } | { kind: "staff"; member: Staff }
  | { kind: "staff-centre" } | { kind: "staff-assign"; member?: Staff } | { kind: "remove"; record: Removal }
  | { kind: "account"; account?: AccountRow } | { kind: "profile" } | { kind: "password" };

export function WorkspaceApp({ page: initialPage, initial, initialDashboard }: {
  page: PageName; initial: Workspace; initialDashboard?: Promise<DashboardData | null>;
}) {
  // Tab switching is client-side: the server route still owns the initial
  // load, refresh and role redirects, but switching tabs below only changes
  // this state and the URL — it does not navigate, so the sidebar, filters
  // and already-loaded data are not torn down and rebuilt on every click.
  const [page, setPage] = useState<PageName>(initialPage);
  const [dialog, setDialog] = useState<Dialog>();
  const [dashboardSeed, setDashboardSeed] = useState(initialDashboard);
  // A server navigation (direct load, refresh, or a role redirect to
  // /dashboard) re-renders this component with a new `page` prop; adopt it
  // during render (the React-recommended derived-state pattern — not an
  // effect, so no cascading render). Client-side tab switches below do not
  // change the prop, so this is a no-op for them.
  const [prevInitialPage, setPrevInitialPage] = useState(initialPage);
  if (prevInitialPage !== initialPage) {
    setPrevInitialPage(initialPage);
    setPage(initialPage);
    setDialog(undefined);
    setDashboardSeed(initialDashboard);
  }
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [revision, setRevision] = useState(0);
  const [toast, setToast] = useState("");
  const [logoutError, setLogoutError] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const refreshed = useResource<Workspace>(revision > 0 ? "/api/tracker/directory" : null, revision);
  const workspace = refreshed?.data ?? initial;
  const { actor } = workspace;
  const admin = actor.role === "admin";
  const manager = admin || actor.role === "manager";
  const info = navigation.find(item => item.key === page)!;
  const users = useResource<UsersData>(dialog?.kind === "staff-assign" ? "/api/tracker/users" : null, revision);
  const available = (key: PageName) => key === "users" || key === "settings" ? admin
    : key === "staff" || key === "records" ? manager : key === "my-leave" ? actor.role !== "viewer" : true;
  // Browser back / forward: pushState entries created by switchPage fire
  // popstate instead of navigating, so mirror the URL back into state.
  // Anything that is not a section this role may see (e.g. /login after a
  // session ends) is left to the server with a full navigation.
  useEffect(() => {
    const onPopState = () => {
      const section = window.location.pathname.replace(/^\/+|\/+$/g, "");
      if (section === "") { setPage("dashboard"); setDialog(undefined); window.history.replaceState(null, "", "/dashboard"); return; }
      if ((navigation as readonly { key: string }[]).some(item => item.key === section) && available(section as PageName)) {
        if (section !== "dashboard") setDashboardSeed(undefined);
        setPage(section as PageName); setDialog(undefined); return;
      }
      window.location.href = window.location.pathname + window.location.search;
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
    // `available` closes over the (session-stable) actor; re-register if it changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actor]);
  function switchPage(next: PageName, event?: MouseEvent<HTMLAnchorElement>) {
    if (event && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)) return;
    event?.preventDefault();
    setMobileOpen(false);
    if (next === page) return;
    if (!available(next)) return; // Server remains the authority on refresh.
    setDialog(undefined);
    setDashboardSeed(undefined);
    setPage(next);
    window.history.pushState(null, "", "/" + next);
    window.scrollTo(0, 0);
  }
  const canAdd = workspace.people.some(person => canAddLeave(actor, person));
  const actions = {
    canAdd,
    add: (selection: LeaveSelection = {}) => {
      if (selection.record || canAdd) setDialog({ kind: "leave", selection });
    },
    view: (id: string) => setDialog({ kind: "detail", id }),
  };
  function saved(message: string) {
    setRevision(value => value + 1);
    setDialog(undefined);
    setToast(message);
  }
  function theme() {
    const root = document.documentElement;
    const next = root.dataset.theme === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    try { localStorage.setItem("leave-theme", next); } catch {}
  }
  async function logout() {
    setSigningOut(true);
    try { await request("/api/auth/sign-out", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }); navigateAfterAuth("/login"); }
    catch (error) { setLogoutError((error as Error).message); setSigningOut(false); }
  }
  const close = () => setDialog(undefined);
  const initials = actor.name.split(" ").slice(0, 2).map(part => part[0]).join("");
  return <div className={collapsed ? "workspace collapsed" : "workspace"}>
    <a href="#workspace-content" className="skip-link">Skip to content</a>
    {mobileOpen && <button aria-label="Close navigation" className="mobile-scrim" onClick={() => setMobileOpen(false)} />}
    <aside className={mobileOpen ? "sidebar mobile-open" : "sidebar"}>
      <div className="sidebar-top"><Brand settings={workspace.settings} />
        <button className="mobile-close" aria-label="Close navigation" onClick={() => setMobileOpen(false)}><X size={20} /></button></div>
      <nav aria-label="Main navigation">
        {["Workspace", "Management"].map(group => {
          const items = navigation.filter(item => item.group === group && available(item.key));
          return items.length > 0 && <div className="nav-group" key={group}><p>{group}</p>
            {items.map(item => <a key={item.key} href={"/" + item.key} title={item.title}
              className={item.key === page ? "nav-link selected" : "nav-link"} aria-current={item.key === page ? "page" : undefined}
              onPointerEnter={item.key === "calendar" ? preloadCalendar : undefined} onFocus={item.key === "calendar" ? preloadCalendar : undefined}
              onClick={event => switchPage(item.key, event)}>
              <item.icon size={19} /><span>{item.title}</span></a>)}</div>;
        })}
      </nav>
      <div className="sidebar-bottom">
        <button className="nav-link theme-switch" title="Toggle light or dark appearance" onClick={theme}><Moon size={18} className="light-icon" /><Sun size={18} className="dark-icon" /><span>Toggle appearance</span></button>
        <button className="nav-link profile-link" title="Your profile" onClick={() => setDialog({ kind: "profile" })}>
          <span className="profile-avatar">{initials}</span><span className="profile-label"><strong>{actor.name}</strong><small>{roleLabels[actor.role]}</small></span><ChevronDown size={15} />
        </button>
        <button className="nav-link" title="Log out" onClick={logout} disabled={signingOut}><LogOut size={18} /><span>{signingOut ? "Signing out…" : "Log out"}</span></button>
      </div>
    </aside>
    <div className="main-column">
      <header className="topbar">
        <button className="button icon-button mobile-menu" aria-label="Open navigation" onClick={() => setMobileOpen(true)}><Menu size={20} /></button>
        <button className="button icon-button collapse-button" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} onClick={() => setCollapsed(!collapsed)}>{collapsed ? <PanelLeftOpen size={19} /> : <PanelLeftClose size={19} />}</button>
        <span className="topbar-label">{info.group} <span>/</span> <strong>{info.title}</strong></span>
        <span className="topbar-date"><CalendarDays size={16} />{shortDay(workspace.today)}, {displayDate(workspace.today, workspace.settings.dateFormat)}</span>
        {actions.canAdd && <Button className="add-leave" variant="primary" onClick={() => actions.add()}><Plus size={17} /> Add Leave</Button>}
      </header>
      <main className="main-content" id="workspace-content">
        <div className="page-heading"><h1>{info.title}</h1><p>{info.description}</p></div>
        <ErrorMessage message={logoutError || refreshed?.error || ""} />
        {page === "dashboard" && <Suspense fallback={<p className="loading" role="status">Loading dashboard…</p>}>
          <Dashboard workspace={workspace} revision={revision} actions={actions} initial={revision === 0 ? dashboardSeed : undefined} navigate={switchPage} />
        </Suspense>}
        {page === "calendar" && <CalendarPage workspace={workspace} revision={revision} actions={actions} />}
        {page === "availability" && <AvailabilityPage workspace={workspace} revision={revision} actions={actions} />}
        {(page === "my-leave" || page === "records") && <Records workspace={workspace} revision={revision} actions={actions} personal={page === "my-leave"} />}
        {page === "staff" && <StaffPage workspace={workspace} revision={revision} onEdit={member => setDialog({ kind: "staff", member })}
          onCentre={admin ? () => setDialog({ kind: "staff-centre" }) : undefined}
          onAssign={admin ? member => setDialog({ kind: "staff-assign", member }) : undefined}
          onRemove={admin ? record => setDialog({ kind: "remove", record }) : undefined} onSaved={saved} />}
        {page === "users" && <UsersPage workspace={workspace} revision={revision} onEdit={draft => setDialog({ kind: "account", ...draft })}
          onRemove={record => setDialog({ kind: "remove", record })} />}
        {page === "settings" && <SettingsPage workspace={workspace} revision={revision} onSaved={saved} />}
      </main>
    </div>
    {toast && <div className="toast" role="status">{toast}<button aria-label="Dismiss confirmation" onClick={() => setToast("")}><X size={17} /></button></div>}
    {dialog?.kind === "leave" && <LeaveForm workspace={workspace} selection={dialog.selection} onClose={close} onSaved={saved} />}
    {dialog?.kind === "detail" && <LeaveDetail id={dialog.id} workspace={workspace} onClose={close} onEdit={record => actions.add({ record })} onDeleted={saved} />}
    {dialog?.kind === "staff" && <StaffEditor workspace={workspace} member={dialog.member} onClose={close} onSaved={saved} />}
    {dialog?.kind === "staff-centre" && <LocationEditor draft={{ kind: "centre" }} centres={workspace.centres} onClose={close} onSaved={saved} />}
    {dialog?.kind === "remove" && <RemoveDialog record={dialog.record} onClose={close} onSaved={saved} />}
    {dialog?.kind === "staff-assign" && (users?.data
      ? <StaffAssignmentEditor workspace={workspace} accounts={users.data.accounts} member={dialog.member} onClose={close} onSaved={saved} />
      : <Modal title="User assignment" description={users?.error ? "" : "Loading user accounts…"} onClose={close}><ErrorMessage message={users?.error ?? ""} /></Modal>)}
    {dialog?.kind === "account" && <UserEditor workspace={workspace} account={dialog.account} onClose={close} onSaved={saved} />}
    {dialog?.kind === "profile" && <Modal title="Your profile" description={roleLabels[actor.role]} onClose={close}>
      <dl className="detail-grid"><div><dt>Name</dt><dd>{actor.name}</dd></div><div><dt>Email</dt><dd>{actor.email}</dd></div></dl>
      <div className="modal-actions"><Button onClick={close}>Close</Button>
        {actor.role !== "viewer" && <Button variant="primary" onClick={() => setDialog({ kind: "password" })}>Change password</Button>}</div>
    </Modal>}
    {dialog?.kind === "password" && <EditForm title="Change your password" description="You will be signed out of all sessions after saving." onClose={close}
      onSaved={() => navigateAfterAuth("/login")} submit={fields => tracker("password", {
        current: inputValue(fields, "current"), password: inputValue(fields, "password"), confirm: inputValue(fields, "confirm"),
      })}>
      <InputField label="Current password" wide><input name="current" type="password" autoComplete="current-password" maxLength={128} required /></InputField>
      <InputField label="New password" wide><input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required /></InputField>
      <InputField label="Confirm new password" wide><input name="confirm" type="password" autoComplete="new-password" minLength={12} maxLength={128} required /></InputField>
    </EditForm>}
  </div>;
}
