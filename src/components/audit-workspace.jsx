import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { CheckCircle2, Download, FlaskConical, Pencil, Play, Plus, RefreshCw, Save, Search, StickyNote, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CollapsibleRail } from "@/components/ui/collapsible-rail";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { AnimatedTabs } from "@/components/ui/animated-tabs";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useToast } from "@/components/ui/toast";
import { useTransition } from "@/components/ui/transition";
import { DataTable } from "@/components/data-table";
import { auditProgress, auditTally, cn, identifiersMatch, scanKey } from "@/lib/utils";
import { ItemSheet, resizeImage } from "@/components/item-sheet";
import { categoryOf, combineAudits, findKnownIssue } from "@/lib/inventory";
import { caseAbbreviation, exportAuditWorkbook } from "@/lib/export";

const compareKey = (value) => { const key = scanKey(value); return /^\d+$/.test(key) ? key.replace(/^0+(?=\d)/, "") : key; };

const rowTone = {
  extra: "bg-rose-100 text-rose-900 hover:bg-rose-100",
  match: "bg-emerald-100 text-emerald-900 hover:bg-emerald-100",
  short: "",
  over: "bg-rose-100 text-rose-900 hover:bg-rose-100",
};
const resultLabel = { extra: "Not in audit", match: "Matched", short: "Short", over: "Over" };
const issueTone = "bg-indigo-100 text-indigo-900 hover:bg-indigo-100";
const resultVariant = { extra: "destructive", match: "success", short: "warning", over: "destructive" };

function Empty({ title, detail }) {
  return <Card className="border-dashed"><CardContent className="p-8 text-center"><p className="font-semibold">{title}</p><p className="mt-1 text-sm text-slate-500">{detail}</p></CardContent></Card>;
}

// Owns the typed value so keystrokes only re-render this input, not the whole audit.
function ScanInput({ byStyle, disabled, onSubmit }) {
  const [value, setValue] = useState("");
  const submit = () => { if (onSubmit(value)) setValue(""); };
  return <>
    <Input autoFocus className="h-8 text-xs" inputMode={byStyle ? "text" : "numeric"} value={value} onChange={(event) => setValue(event.target.value)} onKeyDown={(event) => event.key === "Enter" && submit()} placeholder={byStyle ? "Scan or type style number" : "Scan or type SKU"} />
    <Button size="sm" className="h-8 text-xs" disabled={disabled || !value.trim()} onClick={submit}>{byStyle ? "Add style" : "Add SKU"}</Button>
  </>;
}

export function AuditWorkspace({ state, update }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const audit = id ? state.audits.find((item) => item.id === id) : state.audits.find((item) => item.status === "in-progress");
  const [initials, setInitials] = useState(audit?.initials ?? "");
  const [locationName, setLocationName] = useState("");
  const toast = useToast();
  const transition = useTransition();
  const [tab, setTab] = useState("scan");
  const [controlsEl, setControlsEl] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState("");
  const [inputMode, setInputMode] = useState("sku");
  const [unlocking, setUnlocking] = useState(false);
  const [unlockCode, setUnlockCode] = useState("");
  const [noteDraft, setNoteDraft] = useState(audit?.finalNote ?? "");
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [mergeCandidateId, setMergeCandidateId] = useState(null);
  const [auditSearch, setAuditSearch] = useState("");
  const [detail, setDetail] = useState(null);
  const [pinned, setPinned] = useState(false);

  useEffect(() => {
    if (!audit) return;
    try {
      const recent = JSON.parse(localStorage.getItem("inventory-audit-recent")) ?? [];
      localStorage.setItem("inventory-audit-recent", JSON.stringify([audit.id, ...recent.filter((value) => value !== audit.id)].slice(0, 8)));
    } catch { /* recent list is optional */ }
  }, [audit?.id]);

  const tally = useMemo(() => (audit ? auditTally(audit) : null), [audit]);
  const auditItemsByIdentifier = useMemo(() => {
    const bySku = new Map();
    const byStyle = new Map();
    (audit?.items ?? []).forEach((item) => {
      const sku = compareKey(item.sku);
      const style = compareKey(item.style);
      if (sku && !bySku.has(sku)) bySku.set(sku, item);
      if (style && !byStyle.has(style)) byStyle.set(style, item);
    });
    return { bySku, byStyle };
  }, [audit?.items]);
  if (!audit) return <Empty title="No audit selected" detail="Start an audit from the dashboard or calendar to begin scanning." />;

  const displayName = String(audit.name).startsWith(audit.category) ? String(audit.name).replace(audit.category, caseAbbreviation(audit.category)) : audit.name;
  const byStyle = inputMode === "style";
  const closed = audit.status === "completed";
  const phase = closed ? "closed" : audit.phase ?? (audit.scans.length ? "paused" : "ready");
  const progress = auditProgress(audit);
  const expectedUnits = [...tally.expected.values()].reduce((sum, value) => sum + value, 0);
  const foundUnits = [...tally.scanned.values()].reduce((sum, value) => sum + value, 0);
  const cleanInitials = initials.trim().toUpperCase();

  const patch = (changes) => update((current) => ({ ...current, audits: current.audits.map((candidate) => candidate.id === audit.id ? { ...candidate, ...changes } : candidate) }));
  const combineCandidate = state.audits.find((candidate) => candidate.id === mergeCandidateId && candidate.status !== "completed" && candidate.id !== audit.id);
  const addAudit = () => {
    if (!combineCandidate || closed) return;
    let combined = false;
    update((current) => {
      const target = current.audits.find((candidate) => candidate.id === audit.id);
      const source = current.audits.find((candidate) => candidate.id === combineCandidate.id);
      if (!target || !source || target.status === "completed" || source.status === "completed") return current;
      combined = true;
      return { ...current, audits: current.audits.filter((candidate) => candidate.id !== source.id).map((candidate) => candidate.id === target.id ? combineAudits(target, source) : candidate) };
    });
    setMergeCandidateId(null);
    if (combined) {
      setNoteDraft((current) => [...new Set([current, combineCandidate.finalNote].filter(Boolean))].join(" · "));
      setTab("items");
      toast(`${caseAbbreviation(combineCandidate.category)} added to this audit.`, { variant: "success" });
    } else {
      toast("This audit can no longer be combined.", { variant: "error" });
    }
  };

  const start = () => { if (!cleanInitials) return; transition(phase === "paused" ? "Resuming audit" : "Starting audit", () => { patch({ phase: "running", initials: cleanInitials, startedAt: audit.startedAt ?? new Date().toISOString() }); setNotice(""); }, { detail: phase === "paused" ? "Restoring your saved progress…" : "Setting up your scan session…" }); };
  const saveAndClose = () => transition("Saving progress", () => { patch({ phase: "paused" }); navigate("/dashboard"); requestAnimationFrame(() => document.getElementById("page-title")?.focus()); }, { detail: "Closing audit and returning to dashboard…" });
  const finish = () => { if (!cleanInitials) return; transition("Completing audit", () => { patch({ status: "completed", phase: "closed", initials: cleanInitials, completedBy: cleanInitials, completedAt: new Date().toISOString() }); setConfirming(false); setTab("scan"); requestAnimationFrame(() => document.getElementById("workspace-title")?.focus()); }, { detail: "Finalizing results and archiving…" }); };
  const reopen = () => { if (unlockCode.trim() !== "0808") return toast("Incorrect code", { variant: "error" }); setUnlocking(false); setUnlockCode(""); transition("Reopening audit", () => { patch({ status: "in-progress", phase: "running", completedAt: null, completedBy: null }); setTab("scan"); }, { detail: "Restoring audit for editing…" }); };
  const snapshot = audit.snapshot ?? { sourceName: "", sourceUploadedAt: "", takenAt: audit.createdAt };
  const snapshotLabel = `Snapshot of ${snapshot.sourceName || "inventory source"} taken ${new Date(snapshot.takenAt || audit.createdAt).toLocaleString()}`;
  const refreshItems = () => {
    const categories = audit.categories ?? [audit.category];
    const items = state.inventory.filter((item) => categories.includes(categoryOf(item))).map((item) => ({ ...item }));
    if (!items.length) return toast(`No rows for ${String(audit.category).toUpperCase()} in the current source (${state.sourceName || "none loaded"}). Upload an updated file from the sidebar first.`, { variant: "error", duration: 6000 });
    if (!window.confirm(`Replace this audit's inventory snapshot with the current source (${state.sourceName})? Scans are kept, but expected quantities will change.`)) return;
    patch({ items, snapshot: { sourceName: state.sourceName, sourceUploadedAt: state.sourceUploadedAt ?? "", takenAt: new Date().toISOString() } });
    toast(`Audit updated from ${state.sourceName}: ${items.length} reference SKUs.`, { variant: "success" });
  };
  const updateButton = (size) => <Button variant="outline" size={size} title={snapshotLabel} onClick={refreshItems}><RefreshCw className="h-4 w-4" />Update audit with current source</Button>;

  const addScan = (sku) => {
    if (!locationName || !sku.trim()) return false;
    const lookup = (list) => byStyle ? list.find((item) => identifiersMatch(item.style, sku)) : list.find((item) => identifiersMatch(item.sku, sku)) ?? list.find((item) => identifiersMatch(item.style, sku));
    const reference = lookup(audit.items) ?? lookup(state.inventory ?? []);
    patch({ scans: [...audit.scans, { id: crypto.randomUUID(), sku: reference?.sku ?? sku.trim(), description: reference?.description ?? "", style: reference?.style ?? "", category: reference ? categoryOf(reference) : "", qty: 1, section: audit.scans.find((scan) => scan.location === locationName)?.section ?? audit.sectionsCompleted ?? 0, location: locationName, timestamp: new Date().toISOString() }] });
    return true;
  };
  const reopenSection = (name) => {
    if (phase !== "running") return;
    setLocationName(name);
    if (audit.completedLocations.includes(name)) {
      patch({ completedLocations: audit.completedLocations.filter((location) => location !== name) });
      toast(`Section "${name}" reopened. Add your scans, then complete it again.`, { variant: "success" });
    }
  };
  const removeScan = (scan) => patch({ scans: audit.scans.filter((item) => item.id !== scan.id), completedLocations: audit.completedLocations.filter((location) => location !== scan.location) });
  const exportAudit = async (format) => {
    setExporting(true);
    try {
      await exportAuditWorkbook(audit, { compareKey, format, caseFor, inventoryFor });
      setExportOpen(false);
    } catch (error) {
      toast(error.message || "Could not export this audit.", { variant: "error" });
    } finally {
      setExporting(false);
    }
  };
  const completeSection = () => {
    if (!locationName || !audit.scans.some((scan) => scan.location === locationName)) return;
    patch({ completedLocations: [...new Set([...audit.completedLocations, locationName])], sectionsCompleted: (audit.sectionsCompleted ?? 0) + 1 });
    toast(`Section "${locationName}" has been completed.`, { variant: "success" });
    setLocationName("");
  };

  const inventoryFor = (scan) => state.inventory.find((item) => identifiersMatch(item.sku, scan.sku)) ?? state.inventory.find((item) => item.style && identifiersMatch(item.style, scan.sku));
  const caseFor = (scan) => {
    const match = inventoryFor(scan);
    return match ? categoryOf(match) : null;
  };
  const auditItemFor = (scan) => {
    const key = compareKey(scan.sku);
    return auditItemsByIdentifier.bySku.get(key) ?? auditItemsByIdentifier.byStyle.get(key);
  };
  const caseCategoryForScan = (scan) => {
    const status = tally.status(scan);
    const item = auditItemFor(scan);
    const categories = audit.categories ?? [audit.category];
    const savedCategory = categories.includes(scan.category) ? scan.category : null;
    const category = status === "extra" ? caseFor(scan) : savedCategory ?? (item ? categoryOf(item) : null);
    return (categories.length > 1 || String(audit.category).includes(" + ")) && category === audit.category ? null : category;
  };
  const refreshScanDetails = () => {
    let updated = 0;
    const scans = audit.scans.map((scan) => {
      const auditItem = auditItemFor(scan);
      const sourceItem = inventoryFor(scan);
      const reference = sourceItem ?? auditItem;
      const category = categoryOf(auditItem ?? sourceItem ?? {});
      if (!reference) return scan;
      const scannedStyle = reference.style && identifiersMatch(reference.style, scan.sku) && !identifiersMatch(reference.sku, scan.sku);
      const next = {
        ...scan,
        sku: scannedStyle ? reference.sku : scan.sku,
        description: scan.description || sourceItem?.description || auditItem?.description || "",
        style: scan.style || sourceItem?.style || auditItem?.style || "",
        category: category === "(BLANK)" ? scan.category ?? "" : category,
      };
      if (next.sku === scan.sku && next.description === scan.description && next.style === scan.style && next.category === scan.category) return scan;
      updated += 1;
      return next;
    });
    if (!updated) return toast("No missing scan details could be filled from the current inventory.", { variant: "error" });
    patch({ scans });
    toast(`Refreshed details for ${updated} scan${updated === 1 ? "" : "s"}.`, { variant: "success" });
  };

  const detailKey = detail ? compareKey(detail.sku) : "";
  const addImages = async (files) => {
    try {
      const added = await Promise.all(files.filter((file) => file.type.startsWith("image/")).map((file) => resizeImage(file)));
      if (added.length) update((current) => ({ ...current, audits: current.audits.map((candidate) => candidate.id === audit.id ? { ...candidate, itemImages: { ...candidate.itemImages, [detailKey]: [...(candidate.itemImages?.[detailKey] ?? []), ...added] } } : candidate) }));
    } catch (error) { toast(error.message, { variant: "error" }); }
  };
  const saveNote = (sku, text) => {
    const key = compareKey(sku);
    const notes = { ...audit.itemNotes };
    if (text.trim()) notes[key] = text.trim(); else delete notes[key];
    patch({ itemNotes: notes });
    setDetail((current) => current && compareKey(current.sku) === key ? { ...current, auditNote: text.trim() } : current);
  };
  const removeImage = (index) => patch({ itemImages: { ...audit.itemImages, [detailKey]: (audit.itemImages?.[detailKey] ?? []).filter((_, position) => position !== index) } });
  const issueFor = (entry) => findKnownIssue(state.knownIssues, entry);
  const openDetail = (entry) => {
    const sku = entry.sku;
    const item = audit.items.find((candidate) => identifiersMatch(candidate.sku, sku)) ?? state.inventory.find((candidate) => identifiersMatch(candidate.sku, sku)) ?? {};
    const scans = audit.scans.filter((scan) => identifiersMatch(scan.sku, sku));
    const expected = tally.expected.get(sku) ?? tally.expected.get(item.sku) ?? null;
    const scanned = scans.reduce((sum, scan) => sum + (Number(scan.qty) || 0), 0);
    setDetail({
      ...item,
      sku,
      description: entry.description || item.description || "",
      style: entry.style || item.style || "",
      expected,
      scanned,
      over: expected !== null && scanned > expected ? scanned - expected : null,
      result: scans.length || expected !== null ? resultLabel[expected === null ? "extra" : scanned === expected ? "match" : scanned > expected ? "over" : "short"] : null,
      locations: [...new Set(scans.map((scan) => scan.location))].join(", "),
      issue: issueFor({ sku, style: entry.style || item.style }),
      auditNote: audit.itemNotes?.[compareKey(sku)] ?? "",
    });
  };

  const columns = [
    { accessorKey: "sku", header: "SKU" },
    { accessorKey: "description", header: "Description", meta: "wide", cell: ({ getValue }) => getValue() ? <Tooltip><TooltipTrigger asChild><span className="block w-[16rem] max-w-[16rem] cursor-default truncate whitespace-nowrap">{getValue()}</span></TooltipTrigger><TooltipContent className="max-w-md">{getValue()}</TooltipContent></Tooltip> : null },
    { accessorKey: "style", header: "Style" },
    { accessorKey: "location", header: "Location" },
    { id: "case", header: "Case code", accessorFn: (scan) => { const category = caseCategoryForScan(scan); return category ? caseAbbreviation(category) : "Unknown"; }, cell: ({ row, getValue }) => tally.status(row.original) === "extra" ? <span className="font-semibold uppercase">{caseFor(row.original) ? `In ${getValue()}` : "Not in any inventory case"}</span> : <span className="uppercase">{getValue()}</span> },
    { accessorKey: "qty", header: "Scanned" },
    { id: "total", header: "Audit total", accessorFn: (scan) => tally.totalFor(scan).total, cell: ({ row }) => { const { total, expected } = tally.totalFor(row.original); return expected === null ? `${total} / —` : `${total} / ${expected}`; } },
    { id: "result", header: "Result", accessorFn: (scan) => tally.status(scan), cell: ({ getValue }) => <Badge variant={resultVariant[getValue()]}>{resultLabel[getValue()]}</Badge> },
    ...(!closed ? [{ id: "remove", header: "", enableSorting: false, cell: ({ row }) => <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={`Remove scan for ${row.original.sku}`} onClick={(event) => { event.stopPropagation(); removeScan(row.original); }}><X className="h-4 w-4 text-rose-600" /></Button> }] : []),
  ];

  const doneVariant = (name) => {
    const scans = audit.scans.filter((scan) => scan.location === name);
    if (scans.some((scan) => tally.status(scan) === "extra" && !issueFor(scan))) return "destructive";
    return scans.some((scan) => issueFor(scan)) ? "indigo" : "success";
  };
  const locationSummary = [...audit.scans.reduce((map, scan) => map.set(scan.location, (map.get(scan.location) ?? 0) + (Number(scan.qty) || 0)), new Map())];

  const view = closed && tab === "scan" ? "items" : phase === "paused" && tab !== "combine" ? "items" : tab;
  const tabList = closed ? [["items", "Audit"], ["sections", "Sections"]] : [["scan", "Scan"], ["items", "Audit"], ["sections", "Sections"], ["combine", "Add audit"]];
  const tabs = <AnimatedTabs id="audit-workspace" tabs={tabList} value={view} onChange={setTab} className="w-[18rem] max-w-full" />;
  const availableAudits = state.audits.filter((candidate) => candidate.id !== audit.id && candidate.status !== "completed");
  const query = auditSearch.trim().toLocaleLowerCase();
  const matchingAudits = availableAudits.filter((candidate) => [candidate.name, candidate.category, ...(candidate.categories ?? [])].some((value) => String(value ?? "").toLocaleLowerCase().includes(query)));
  const hasStarted = (candidate) => candidate.phase === "running" || candidate.phase === "paused" || Boolean(candidate.startedAt) || candidate.scans.length > 0;
  const auditGroups = [
    ["In progress", matchingAudits.filter(hasStarted)],
    ["Not started", matchingAudits.filter((candidate) => !hasStarted(candidate))],
  ].filter(([, candidates]) => candidates.length);
  const combinePanel = <Card><CardHeader><CardTitle>Add another audit</CardTitle><CardDescription>Search in-progress or not-started audits, then choose one to bring its items and saved work into {displayName}. You’ll confirm before anything changes.</CardDescription></CardHeader><CardContent className="space-y-3">
    {availableAudits.length > 0 && <label className="relative block"><Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" /><Input value={auditSearch} onChange={(event) => setAuditSearch(event.target.value)} className="pl-9" placeholder="Search audits by name or category" aria-label="Search audits to add" /></label>}
    {auditGroups.length ? auditGroups.map(([group, candidates]) => <section key={group} className="space-y-2"><h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{group} ({candidates.length})</h3>{candidates.map((candidate) => <div key={candidate.id} className="flex flex-wrap items-center gap-3 rounded-lg border p-3"><div className="min-w-0 flex-1"><p className="font-semibold uppercase">{candidate.name}</p><p className="text-sm text-slate-500">{candidate.items.length} reference SKUs · {candidate.scans.length} scans saved</p></div><Button variant="outline" onClick={() => setMergeCandidateId(candidate.id)}><Plus className="h-4 w-4" />Add to audit</Button></div>)}</section>)
      : <p className="rounded-lg border border-dashed p-5 text-sm text-slate-500">{availableAudits.length ? "No audits match your search." : "No other in-progress or not-started audits are available to add."}</p>}
  </CardContent></Card>;
  const mergeConfirmSheet = <Sheet open={Boolean(combineCandidate)} onOpenChange={(open) => { if (!open) setMergeCandidateId(null); }}>
    <SheetContent>
      <SheetTitle>Confirm adding audit</SheetTitle>
      <SheetDescription className="mt-2">{combineCandidate && <>Add <b>{combineCandidate.name}</b> to <b>{displayName}</b>? Its inventory, scans, locations, notes, and images will be combined, and it will no longer appear as a separate in-progress audit.</>}</SheetDescription>
      <div className="mt-6 flex justify-end gap-2"><Button variant="outline" onClick={() => setMergeCandidateId(null)}>Cancel</Button><Button disabled={!combineCandidate} onClick={addAudit}>Confirm and add</Button></div>
    </SheetContent>
  </Sheet>;

  const toolbar = <div className={cn("flex min-w-0 flex-1 flex-wrap items-center justify-end gap-x-4 gap-y-2 transition-[opacity,transform] duration-300 ease-out motion-reduce:transition-none", view === "sections" ? "pointer-events-none translate-x-4 opacity-0" : "translate-x-0 opacity-100")} aria-hidden={view === "sections"} inert={view === "sections"}><div className="flex flex-wrap gap-3 text-xs text-slate-500">{view === "items" ? <><span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-indigo-200" />Has note / known issue</span><span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-emerald-200" />Complete</span><span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm border border-slate-300 bg-white" />Still missing</span></> : <><span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-rose-300" />Not in audit</span><span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-indigo-300" />Known issue</span><span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm border border-slate-300 bg-white" />Quantity differs</span><span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-emerald-300" />Quantity met</span></>}</div><div ref={setControlsEl} className="flex items-center" /></div>;

  const progressBar = <div className="flex min-w-0 flex-wrap items-center gap-x-6 gap-y-2 h-11 rounded-lg bg-slate-900 px-4 text-sm text-white"><span className="text-xl font-bold">{progress}%</span><div className="h-2 min-w-32 flex-1 overflow-hidden rounded bg-slate-700"><div className="h-full bg-sky-400" style={{ width: `${progress}%` }} /></div><span>{expectedUnits} expected</span><span>{foundUnits} scanned</span><span>{audit.items.length} SKUs</span><span>{tally.extra.size} not in audit</span></div>;

  const sidebar = <CollapsibleRail key={audit.id} persistKey={`inventory-audit-rail:${audit.id}`} title="Completed sections" width="18rem" emptyText="No sections started" contentClassName="stagger space-y-1" dots={locationSummary.map(([name, units]) => ({ id: name, label: `${name} · ${units} units · ${audit.completedLocations.includes(name) ? "Completed" : "Open"}`, tone: audit.completedLocations.includes(name) ? "success" : "danger" }))}>
        {locationSummary.length ? locationSummary.map(([name, units]) => <button key={name} type="button" disabled={phase !== "running"} onClick={() => reopenSection(name)} title="Select this section to add more scans" className={cn("flex w-full items-center justify-between gap-1 whitespace-nowrap rounded px-1 py-0.5 text-left", phase === "running" && "hover:bg-slate-100", name === locationName && "bg-sky-50 ring-1 ring-sky-300")}><span>{name}</span><span className="flex items-center gap-2 text-slate-500">{units} units{audit.completedLocations.includes(name) ? <Badge variant={doneVariant(name)}>Done</Badge> : <Badge variant="secondary">Open</Badge>}</span></button>) : null}
    </CollapsibleRail>;

  const scanPanel = <div className="stagger space-y-5">
      {phase === "running" && <Card><CardHeader className="p-3 pb-1"><CardTitle className="text-sm">Scan items</CardTitle><CardDescription className="text-[11px]">Scan each item individually; every scan counts as one unit.</CardDescription></CardHeader><CardContent className="p-3 pt-0 text-xs">
        <div className="grid gap-2 md:grid-cols-3">
          <select aria-label="Location" className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs" value={locationName} onChange={(event) => setLocationName(event.target.value)}><option value="">Select a location...</option>{state.locations.map((value) => <option key={value}>{value}</option>)}</select>
          <ScanInput byStyle={byStyle} disabled={!locationName} onSubmit={addScan} />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2"><Button size="sm" className="h-8 text-xs" variant="outline" disabled={!locationName || !audit.scans.some((scan) => scan.location === locationName)} onClick={completeSection}>Complete section</Button><AnimatedTabs tabs={[["sku", "SKU"], ["style", "Style #"]]} value={inputMode} onChange={setInputMode} className="w-44" listClassName="border-slate-300" /></div>
      </CardContent></Card>}
      <Card><CardHeader className="p-3 pb-1"><div className="flex flex-wrap items-center justify-between gap-2"><CardTitle className="text-sm">Scan log</CardTitle><Button size="sm" variant="outline" disabled={!audit.scans.length} onClick={refreshScanDetails}><RefreshCw className="h-4 w-4" />Refresh scan details</Button></div></CardHeader><CardContent className="p-3 pt-0 text-[11px] leading-tight [&_td]:px-1.5 [&_td]:py-0.5 [&_th]:h-6 [&_th]:px-1.5 [&_th]:text-[11px]"><TooltipProvider delayDuration={100}><DataTable fillScreen controlsTarget={controlsEl} columns={columns} persistKey={`${audit.id}:scan`} columnsKey="scan-log" data={[...audit.scans].reverse()} searchPlaceholder="Search scanned items..." rowClassName={(scan, previous) => cn(issueFor(scan) ? issueTone : rowTone[tally.status(scan)], previous && (previous.section ?? previous.location) !== (scan.section ?? scan.location) && "border-t-[6px] border-t-slate-400")} /></TooltipProvider></CardContent></Card>
    </div>;

  const stockByKey = audit.items.reduce((map, entry) => {
    const key = compareKey(entry.sku);
    const total = map.get(key) ?? { onHand: 0, availableToSell: null };
    total.onHand += Number(entry.quantity) || 0;
    if (entry.salesFloor != null) total.availableToSell = (total.availableToSell ?? 0) + entry.salesFloor;
    return map.set(key, total);
  }, new Map());
  const itemsBySku = new Map();
  const itemCategoriesBySku = new Map();
  audit.items.forEach((entry) => {
    const key = compareKey(entry.sku);
    if (!itemsBySku.has(key)) itemsBySku.set(key, entry);
    const categories = itemCategoriesBySku.get(key) ?? new Set();
    categories.add(categoryOf(entry));
    itemCategoriesBySku.set(key, categories);
  });
  const itemRows = [...tally.expected].map(([sku, expected]) => {
    const key = compareKey(sku);
    const item = itemsBySku.get(key);
    const itemCategories = [...(itemCategoriesBySku.get(key) ?? [])];
    const stock = stockByKey.get(compareKey(sku));
    const scanned = tally.scanned.get(sku) ?? 0;
    return { sku, note: audit.itemNotes?.[compareKey(sku)] ?? "", description: item?.description ?? "", style: item?.style ?? "", auditCategories: itemCategories, onHand: stock?.onHand ?? null, availableToSell: stock?.availableToSell ?? null, expected, scanned, remaining: Math.max(expected - scanned, 0), over: Math.max(scanned - expected, 0) };
  });
  const auditCategories = audit.categories ?? [audit.category];
  const categoryColors = ["bg-sky-100 text-sky-800 ring-sky-200", "bg-violet-100 text-violet-800 ring-violet-200", "bg-amber-100 text-amber-900 ring-amber-200", "bg-emerald-100 text-emerald-800 ring-emerald-200"];
  const categoryColor = (category) => categoryColors[Math.max(0, auditCategories.indexOf(category)) % categoryColors.length];
  const isCombinedAudit = auditCategories.length > 1;
  const itemColumns = [
    { accessorKey: "sku", header: "SKU" },
    ...(isCombinedAudit ? [{ accessorKey: "auditCategories", header: "Audit", enableSorting: false, cell: ({ row }) => <div className="flex flex-wrap gap-1">{row.original.auditCategories.map((category) => <Badge key={category} className={`border-transparent ring-1 ${categoryColor(category)}`}>{caseAbbreviation(category)}</Badge>)}</div> }] : []),
    { accessorKey: "description", header: "Description", meta: "wide" },
    { accessorKey: "style", header: "Style" },
    { accessorKey: "onHand", header: "On hand", cell: ({ getValue }) => getValue() ?? "—" },
    { accessorKey: "availableToSell", header: "Available to sell", cell: ({ getValue }) => getValue() ?? "—" },
    { accessorKey: "expected", header: "Expected" },
    { accessorKey: "scanned", header: "Scanned" },
    { accessorKey: "remaining", header: "Remaining", cell: ({ row, getValue }) => row.original.over ? <Badge variant="destructive">{row.original.over} over</Badge> : getValue() ? <Badge variant="warning">{getValue()} missing</Badge> : <Badge variant="success">Found</Badge> },
    { id: "note", header: "", enableSorting: false, cell: ({ row }) => <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={`${row.original.note ? "Edit" : "Add"} note for ${row.original.sku}`} title={row.original.note || "Add note"} onClick={(event) => { event.stopPropagation(); openDetail(row.original); }}><StickyNote className={cn("h-4 w-4", row.original.note ? "text-indigo-600" : "text-slate-400")} /></Button> },
  ];
  const itemFilters = [
    { id: "missing", label: "Missing", test: (row) => !row.over && row.remaining > 0 },
    { id: "found", label: "Found", test: (row) => !row.over && !row.remaining },
    { id: "over", label: "Over", test: (row) => row.over > 0 },
    { id: "notes", label: "Has note", test: (row) => Boolean(row.note) },
  ];
  const itemsPanel = <Card><CardHeader className="p-3 pb-1"><CardTitle className="text-sm">Audit Items</CardTitle><CardDescription className="text-xs">Everything expected in this audit. Sort by Remaining to see what is still missing.</CardDescription>{isCombinedAudit && <div className="flex flex-wrap gap-2 pt-2" aria-label="Audit color key">{auditCategories.map((category) => <Badge key={category} className={`border-transparent ring-1 ${categoryColor(category)}`}>{caseAbbreviation(category)}</Badge>)}</div>}</CardHeader><CardContent className="p-3 pt-0 text-xs [&_td]:px-2 [&_td]:py-1 [&_th]:h-7 [&_th]:px-2"><DataTable fillScreen controlsTarget={controlsEl} columns={itemColumns} persistKey={`${audit.id}:items`} columnsKey="audit-items" data={itemRows} filters={itemFilters} searchPlaceholder="Search audit items..." onRowClick={openDetail} rowClassName={(row) => row.note ? "bg-indigo-100 hover:bg-indigo-200" : issueFor(row) ? issueTone : row.over ? "bg-rose-100 hover:bg-rose-200" : row.remaining ? "" : "bg-emerald-50 hover:bg-emerald-50"} /></CardContent></Card>;
  const extraRows = [...audit.scans.filter((scan) => tally.status(scan) === "extra").reduce((map, scan) => {
    const key = compareKey(scan.sku);
    const row = map.get(key) ?? { sku: scan.sku, description: scan.description ?? "", style: scan.style ?? "", scanned: 0, locations: new Set() };
    row.scanned += Number(scan.qty) || 0;
    row.locations.add(scan.location);
    return map.set(key, row);
  }, new Map()).values()].map((row) => ({ ...row, locations: [...row.locations].join(", "), note: audit.itemNotes?.[compareKey(row.sku)] ?? "" }));
  const extraColumns = [
    { accessorKey: "sku", header: "SKU" },
    { accessorKey: "description", header: "Description", meta: "wide" },
    { accessorKey: "style", header: "Style" },
    { accessorKey: "locations", header: "Locations" },
    { accessorKey: "scanned", header: "Scanned" },
    { id: "result", header: "Result", enableSorting: false, cell: () => <Badge variant="destructive">Not in audit</Badge> },
    { id: "note", header: "", enableSorting: false, cell: ({ row }) => <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={`${row.original.note ? "Edit" : "Add"} note for ${row.original.sku}`} title={row.original.note || "Add note"} onClick={(event) => { event.stopPropagation(); openDetail(row.original); }}><StickyNote className={cn("h-4 w-4", row.original.note ? "text-indigo-600" : "text-slate-400")} /></Button> },
  ];
  const extraPanel = extraRows.length ? <Card><CardHeader className="p-3 pb-1"><CardTitle className="text-sm">Not in audit</CardTitle><CardDescription className="text-xs">Scanned items that are not part of this audit.</CardDescription></CardHeader><CardContent className="p-3 pt-0 text-xs [&_td]:px-2 [&_td]:py-1 [&_th]:h-7 [&_th]:px-2"><DataTable columns={extraColumns} persistKey={`${audit.id}:extra`} data={extraRows} searchPlaceholder="Search not in audit..." onRowClick={openDetail} rowClassName={(row) => row.note ? "bg-indigo-100 hover:bg-indigo-200" : "bg-rose-100 hover:bg-rose-200"} /></CardContent></Card> : null;

  const sectionGroups = [...audit.scans.reduce((map, scan) => {
    const section = map.get(scan.location) ?? new Map();
    const row = section.get(scan.sku) ?? { sku: scan.sku, description: scan.description, style: scan.style, qty: 0 };
    row.qty += Number(scan.qty) || 0;
    return map.set(scan.location, section.set(scan.sku, row));
  }, new Map())].map(([name, rows]) => ({ name, rows: [...rows.values()].sort((a, b) => b.qty - a.qty), units: [...rows.values()].reduce((sum, row) => sum + row.qty, 0) }));
  const sectionColumns = [
    ["Top stock", (name) => /^\s*[1-5]\d\d\s*$/.test(name)],
    ["Understock", (name) => /understock/i.test(name)],
    ["Vault", () => true],
  ];
  const sectionsByColumn = sectionColumns.map(([title]) => ({ title, groups: [] }));
  [...sectionGroups].sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true })).forEach((group) => sectionsByColumn[sectionColumns.findIndex(([, match]) => match(group.name))].groups.push(group));
  const combinedSectionCategories = [...new Set([...auditCategories, ...audit.scans.map((scan) => caseCategoryForScan(scan) ?? "Other")])];
  const combinedSectionGroups = [...audit.scans.reduce((categories, scan) => {
    const category = caseCategoryForScan(scan) ?? "Other";
    const locations = categories.get(category) ?? new Map();
    locations.set(scan.location, (locations.get(scan.location) ?? 0) + (Number(scan.qty) || 0));
    categories.set(category, locations);
    return categories;
  }, new Map())].map(([category, locations]) => ({
    category,
    groups: [...locations].map(([name, units]) => ({ name, units })),
  }));
  const sortedCombinedSectionGroups = combinedSectionCategories.map((category) => ({
    category,
    groups: combinedSectionGroups.find((group) => group.category === category)?.groups ?? [],
  })).concat(combinedSectionGroups.filter((group) => !combinedSectionCategories.includes(group.category)));
  sortedCombinedSectionGroups.forEach(({ category, groups }) => groups
    .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }))
    .forEach((group) => sectionsByColumn[sectionColumns.findIndex(([, match]) => match(group.name))].groups.push({ ...group, category })));
  const sectionsPanel = sectionGroups.length ? <div className="stagger grid items-start gap-4 md:grid-cols-3">
    {sectionsByColumn.map(({ title, groups }) => <Card key={title}>
      <CardHeader className="p-3 pb-1"><CardTitle className="text-sm">{title}</CardTitle></CardHeader>
      <CardContent className="stagger space-y-1 p-3 pt-0 text-[11px] leading-tight">
        {isCombinedAudit ? combinedSectionCategories.map((category) => {
          const categoryGroups = groups.filter((group) => group.category === category);
          return <div key={category} className="space-y-1">
            <h4 className="border-b border-slate-200 px-1 pb-1 pt-2 font-semibold">{caseAbbreviation(category)}</h4>
            {categoryGroups.length ? categoryGroups.map(({ name, units }) => <div key={`${category}:${name}`} className="flex w-full items-center justify-between gap-2 px-1 py-0.5"><span>{name}</span><span className="flex items-center gap-2 text-slate-500">{units} units{audit.completedLocations?.includes(name) ? <Badge variant={doneVariant(name)}>Done</Badge> : <Badge variant="secondary">Open</Badge>}</span></div>) : <p className="px-1 text-slate-500">Nothing scanned here.</p>}
          </div>;
        }) : groups.length ? groups.map(({ name, units }) => <div key={name} className="flex w-full items-center justify-between gap-2 px-1 py-0.5"><span>{name}</span><span className="flex items-center gap-2 text-slate-500">{units} units{audit.completedLocations?.includes(name) ? <Badge variant={doneVariant(name)}>Done</Badge> : <Badge variant="secondary">Open</Badge>}</span></div>) : <p className="text-slate-500">Nothing scanned here.</p>}
      </CardContent>
    </Card>)}
  </div> : <Empty title="No sections scanned" detail="This audit has no scanned sections." />;

  const saveFinal = () => { patch({ finalNote: noteDraft.trim() }); toast("Final note saved", { variant: "success" }); };
  const finalPanel = <Card><CardHeader className="p-3 pb-1"><CardTitle className="text-sm">Final note</CardTitle><CardDescription className="text-xs">Add a closing note. It appears on the Audit Info sheet of the export; review and update it here first.</CardDescription></CardHeader><CardContent className="grid gap-3 p-3 pt-0 text-sm md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
    <label className="grid gap-1 font-medium">Final note<textarea className="min-h-16 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm" value={noteDraft} onChange={(event) => setNoteDraft(event.target.value)} placeholder="Summary, discrepancies, follow-ups…" /></label>
    <Button onClick={saveFinal} disabled={noteDraft.trim() === (audit.finalNote ?? "")}>Save</Button>
  </CardContent></Card>;


  const fullWidth = (panel, extra = null) => <div className="stagger flex min-w-0 flex-col gap-3 pb-24">{panel}{extra}</div>;
  const baseContent = view === "combine" ? fullWidth(combinePanel)
    : phase === "paused" ? fullWidth(itemsPanel, extraPanel)
    : closed ? (view === "sections" ? fullWidth(sectionsPanel) : fullWidth(itemsPanel, <>{extraPanel}{finalPanel}</>))
    : view === "items" ? fullWidth(itemsPanel, extraPanel)
    : view === "sections" ? fullWidth(sectionsPanel)
    : <div className="flex items-start gap-5">{sidebar}<div className="min-w-0 flex-1 pb-24">{scanPanel}</div></div>;

  const content = <>
    <div className={pinned && view === "items" ? "flex items-start gap-4" : ""}>
    <div className="flex min-w-0 flex-1 flex-col gap-3"><div className="enter">{progressBar}</div>{!closed && phase === "paused" && view !== "combine" ? null : <div className="enter relative z-30 flex flex-wrap items-center justify-between gap-3" style={{ "--enter-delay": "50ms" }}>{tabs}{toolbar}</div>}<div key={view} className="stagger" data-hide-scrollbar="">{baseContent}</div></div>
    {view === "items" && <ItemSheet item={detail} pinned={pinned} onPin={() => setPinned((value) => !value)} onClose={() => setDetail(null)} images={detail ? audit.itemImages?.[detailKey] ?? [] : []} onAddImages={detail ? addImages : undefined} onRemoveImage={removeImage} onSaveNote={detail && !closed ? saveNote : undefined} />}
    </div>
  </>;

  const initialsField = (label) => <label className="grid gap-1 text-sm font-medium">{label}<Input className="w-48 uppercase" maxLength={5} value={initials} onChange={(event) => setInitials(event.target.value)} placeholder="e.g. AB" /></label>;

  if (phase === "running") {
    return <>
    <Sheet open onOpenChange={(open) => { if (!open) saveAndClose(); }}>
      <SheetContent side="top" className="!inset-0 !h-screen !w-screen !max-w-none !translate-y-0 overflow-y-auto rounded-none border-0 bg-slate-50 p-0 [&>button]:hidden">
        <SheetTitle className="sr-only">Audit in progress</SheetTitle>
        <SheetDescription className="sr-only">Scan inventory in the active audit, then save progress or complete the audit.</SheetDescription>
      <div className="sticky top-0 z-40 flex flex-wrap items-center gap-3 border-b border-slate-200 bg-white px-5 py-3">
        <div className="min-w-0 flex-1"><Badge variant="warning">Audit in progress</Badge><h2 className="mt-1 truncate text-xl font-bold uppercase">{displayName}</h2><p className="text-xs text-slate-500"><span className="uppercase">{caseAbbreviation(audit.category)}</span> · Associate {audit.initials}</p></div>
        {confirming ? <div className="flex flex-wrap items-end gap-2">{initialsField("Associate initials")}<Button disabled={!cleanInitials} onClick={finish}><CheckCircle2 className="h-4 w-4" />Confirm complete</Button><Button variant="ghost" onClick={() => setConfirming(false)}>Cancel</Button></div>
          : <div className="flex flex-wrap gap-2">{updateButton()}<Button variant="outline" onClick={saveAndClose}><Save className="h-4 w-4" />Close &amp; save progress</Button><Button onClick={() => setConfirming(true)}><CheckCircle2 className="h-4 w-4" />Complete audit</Button></div>}
      </div>
      <div className="w-full p-4 md:p-6">{content}</div>
      </SheetContent>
    </Sheet>
    {mergeConfirmSheet}
    </>;
  }

  return <div className="space-y-6">
    <div className="flex flex-wrap items-start justify-between gap-4"><div><Badge variant={closed ? "success" : "warning"}>{closed ? "Audit closed" : phase === "paused" ? "Progress saved" : "Ready to start"}</Badge><h2 id="workspace-title" tabIndex={-1} className="mt-3 text-2xl font-bold uppercase">{displayName}</h2><p className="mt-1 text-slate-500"><span className="uppercase">{caseAbbreviation(audit.category)}</span> · {audit.items.length} reference SKUs · {snapshotLabel}{audit.initials ? ` · Associate ${closed ? audit.completedBy ?? audit.initials : audit.initials}` : ""}</p></div>{!closed && phase === "paused" && <Button variant="outline" onClick={() => setTab("combine")}><Plus className="h-4 w-4" />Add audit</Button>}{closed && <div className="flex flex-wrap items-center gap-2">{unlocking ? <><Input autoFocus type="password" inputMode="numeric" className="h-9 w-36" value={unlockCode} placeholder="Manager code" aria-label="Manager code" onChange={(event) => setUnlockCode(event.target.value)} onKeyDown={(event) => event.key === "Enter" && reopen()} /><Button onClick={reopen}><Pencil className="h-4 w-4" />Unlock</Button><Button variant="ghost" onClick={() => { setUnlocking(false); setUnlockCode(""); }}>Cancel</Button></> : <Button onClick={() => setUnlocking(true)}><Pencil className="h-4 w-4" />Edit audit</Button>}<Button variant="outline" onClick={() => setExportOpen(true)}><Download className="h-4 w-4" />Export results</Button>{audit.research ? <Button variant="outline" onClick={() => navigate("/research")}><FlaskConical className="h-4 w-4" />In research</Button> : <Button variant="outline" onClick={() => { patch({ research: "queued" }); toast("Added to research", { variant: "success" }); }}><FlaskConical className="h-4 w-4" />Add to research</Button>}</div>}</div>
    <Sheet open={exportOpen} onOpenChange={setExportOpen}>
      <SheetContent>
        <SheetTitle>Choose export format</SheetTitle>
        <SheetDescription className="mt-2">Both formats use the same filename. Choose the version your reviewer needs.</SheetDescription>
        <div className="mt-6 grid gap-3">
          <Button disabled={exporting} onClick={() => exportAudit("new")}>New version</Button>
          <Button variant="outline" disabled={exporting} onClick={() => exportAudit("twc")}>TWC (old version)</Button>
          <p className="text-sm text-slate-500">TWC uses the original Scan and Audit layout, with locations marked beside the scans.</p>
        </div>
      </SheetContent>
    </Sheet>
    {mergeConfirmSheet}
    {notice && <div className="rounded-lg border border-slate-200 bg-white p-3 text-sm" role="status">{notice}</div>}
    {!closed && <Card><CardHeader><CardTitle>{phase === "paused" ? "Resume audit" : "Start audit"}</CardTitle><CardDescription>{phase === "paused" ? "Your progress is saved. This audit keeps its own snapshot of the inventory; use the update button only if you want the latest source." : "This audit uses a snapshot of the inventory taken when it was started, so new source uploads won't change it. Enter the associate's initials, then start. The workspace stays focused until you complete or close the audit."}</CardDescription></CardHeader><CardContent className="flex flex-wrap items-end gap-3">
      {initialsField("Associate initials")}
      <Button disabled={!cleanInitials} onClick={start}><Play className="h-4 w-4" />{phase === "paused" ? "Resume audit" : "Start audit"}</Button>
      {updateButton()}
    </CardContent></Card>}
    <Sheet open={Boolean(combineCandidate)} onOpenChange={(open) => { if (!open) setMergeCandidateId(null); }}>
      <SheetContent>
        <SheetTitle>Confirm adding audit</SheetTitle>
        <SheetDescription className="mt-2">{combineCandidate && <>Add <b>{combineCandidate.name}</b> to <b>{displayName}</b>? Its inventory, scans, locations, notes, and images will be combined, and it will no longer appear as a separate in-progress audit.</>}</SheetDescription>
        <div className="mt-6 flex justify-end gap-2"><Button variant="outline" onClick={() => setMergeCandidateId(null)}>Cancel</Button><Button disabled={!combineCandidate} onClick={addAudit}>Confirm and add</Button></div>
      </SheetContent>
    </Sheet>
    {closed || phase === "paused" ? content : null}
  </div>;
}
