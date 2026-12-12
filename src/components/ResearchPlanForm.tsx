"use client";

import { useChatFields } from "./side-chat/Session";

import { savedToolDraftForm } from "@/lib/tool-workflow";
import { useActionState, useEffect, useId, useState } from "react";
import { ScientificDocumentEditor } from "@/components/ScientificDocumentEditor";
import { DocumentEditorLayout } from "@/components/DocumentEditorLayout";
import { RecordCodeField } from "@/components/RecordCodeField";
import { ResearchPlanPremiseView } from "@/components/ResearchPlanPremiseView";
import { ResearchPlanProtocolPicker } from "@/components/ResearchPlanProtocolPicker";
import { TagFieldLabel } from "@/components/TagFieldLabel";
import { formInputClass, formLabelClass } from "@/components/forms";
import { Button } from "@/components/ui/Button";
import { Card, CardBody } from "@/components/ui/Card";
import { Disclosure } from "@/components/ui/Disclosure";
import { StatusRadioGroup } from "@/components/ui/StatusRadioGroup";
import type { ScientificDocument } from "@/lib/scientific-document";
import type { ResearchPlanProtocolOption } from "@/lib/research-plan-protocol-picker";
import { researchPlanStatusOptions } from "@/lib/status-options";

type ProjectOption = { id: string; name: string };
export type ResearchPlanFormState = { error?: string };
export type ResearchPlanFormAction = (
  previousState: ResearchPlanFormState,
  formData: FormData,
) => Promise<ResearchPlanFormState>;

const initialState: ResearchPlanFormState = {};

export function ResearchPlanForm({
  action,
  projects,
  protocols,
  initial,
}: {
  action: ResearchPlanFormAction;
  projects: ProjectOption[];
  protocols: ResearchPlanProtocolOption[];
  initial: {
    id?: string; updatedAt?: Date | string;
    projectId?: string;
    code?: string | null;
    suggestedCodeSuffix?: string;
    title?: string;
    objective?: string | null;
    hypothesis?: string | null;
    rationale?: string | null;
    status?: string;
    tags?: string[];
    selectedProtocolIds?: string[];
    primaryProtocolId?: string;
    document: ScientificDocument;
  };
}) {
  const workspaceId = useId();
  const [state, formAction, pending] = useActionState(action, initialState);
  const [title, setTitle] = useState(initial.title ?? "");
  const [projectId, setProjectId] = useState(initial.projectId ?? "");
  const [status, setStatus] = useState(initial.status ?? "draft");
  const [codeSuffix, setCodeSuffix] = useState(initial.suggestedCodeSuffix ?? "");
  const [objective, setObjective] = useState(initial.objective ?? "");
  const [hypothesis, setHypothesis] = useState(initial.hypothesis ?? "");
  const [rationale, setRationale] = useState(initial.rationale ?? "");
  useChatFields({ title: [title, setTitle], objective: [objective, setObjective], hypothesis: [hypothesis, setHypothesis], rationale: [rationale, setRationale] }, pending);
  const [restoredProtocols,setRestoredProtocols]=useState<string[]|undefined>();
  const [restoredPrimary,setRestoredPrimary]=useState<string|undefined>();
  useEffect(()=>{try{const saved=savedToolDraftForm(`labnest:tool-record:research_plan:${initial.id ?? new URLSearchParams(location.search).get('toolDraft')}`,initial.updatedAt,Boolean(initial.id)) as Record<string,any>|undefined;if(!saved)return;
    for(const [key,setter] of Object.entries({title:setTitle,projectId:setProjectId,status:setStatus,codeSuffix:setCodeSuffix,objective:setObjective,hypothesis:setHypothesis,rationale:setRationale}))if(typeof saved[key]==='string')setter(saved[key]);
    if(saved.protocolIds)setRestoredProtocols(Array.isArray(saved.protocolIds)?saved.protocolIds:[saved.protocolIds]);
    if(saved.primaryProtocolId)setRestoredPrimary(saved.primaryProtocolId);
  }catch{}},[initial.id]);
  const project = projects.find((item) => item.id === projectId);
  const statusLabel = researchPlanStatusOptions.find((option) => option.value === status)?.label ?? status;
  const identifier = initial.code ?? (codeSuffix ? `RP-${codeSuffix}` : "Draft Research Plan");

  return (
    <form inert={pending} aria-busy={pending} action={formAction} className="space-y-5">
      {initial.id ? <input type="hidden" name="id" value={initial.id} /> : null}
    {initial.updatedAt ? <input type="hidden" name="expectedUpdatedAt" value={new Date(initial.updatedAt).toISOString()} /> : null}
      <DocumentEditorLayout>
        <div className="document-editor-main"><div id={workspaceId} /><ScientificDocumentEditor toolOwner={{ownerType:"research_plan",ownerId:initial.id}} initialDocument={initial.document} documentType="Research Plan" identifier={identifier} title={title} titlePlaceholder="Untitled Research Plan" titleEditor={<input required value={title} onChange={(event) => setTitle(event.target.value)} className="document-page-title-input" placeholder="Untitled Research Plan" aria-label="Research Plan title" />} headerFacts={[
          { label: "Project", value: project?.name ?? "Not selected" },
          { label: "Status", value: status.replaceAll("_", " ") },
        ]} leadingContent={<div className="document-print-only"><ResearchPlanPremiseView objective={objective} hypothesis={hypothesis} rationale={rationale} /></div>} /></div>
        <aside className="document-editor-sidebar" data-document-metadata="true" aria-label="Research Plan metadata">
          <Card>
            <CardBody>
              <input type="hidden" name="title" value={title} />
              <label><span className={formLabelClass}>Project</span><select required name="projectId" value={projectId} onChange={(event) => setProjectId(event.target.value)} className={formInputClass}><option value="" disabled>Select project</option>{projects.map((projectOption) => <option key={projectOption.id} value={projectOption.id}>{projectOption.name}</option>)}</select></label>
            </CardBody>
          </Card>
          <Disclosure title="Code, status and tags" summary={`RP-${codeSuffix} · ${statusLabel}`}>
            <RecordCodeField label="Plan code" prefix="RP-" name="codeSuffix" minimumDigits={3} placeholder="001" value={codeSuffix} onValueChange={setCodeSuffix} existingCode={initial.id ? initial.code : undefined} />
            <StatusRadioGroup label="Status" name="status" options={researchPlanStatusOptions} value={status} onValueChange={setStatus} required />
            <label><TagFieldLabel /><input name="tags" defaultValue={(initial.tags ?? []).join(", ")} placeholder="RNA, qPCR, imaging" className={formInputClass} /></label>
          </Disclosure>
          <Disclosure title="Scientific premise" summary={objective.trim() || "Objective, hypothesis, rationale"} defaultOpen={Boolean(objective.trim() || hypothesis.trim() || rationale.trim())}>
            <ResearchPlanPremiseEditor objective={objective} hypothesis={hypothesis} rationale={rationale} onObjectiveChange={setObjective} onHypothesisChange={setHypothesis} onRationaleChange={setRationale} />
          </Disclosure>
          <ResearchPlanProtocolPicker key={restoredProtocols?.join(",") ?? "initial"} workspaceId={workspaceId} protocols={protocols} initialSelectedIds={restoredProtocols ?? initial.selectedProtocolIds} initialPrimaryProtocolId={restoredPrimary ?? initial.primaryProtocolId} />
        </aside>
      </DocumentEditorLayout>
      <div className="sticky bottom-4 z-20 flex flex-wrap items-center justify-end gap-3">
        {state.error ? <p role="alert" className="max-w-xl rounded-[var(--ln-radius-control-lg)] border border-error/30 bg-error-surface px-3 py-2 text-sm text-error shadow-soft">{state.error}</p> : null}
        <Button type="submit" variant="primary" size="lg" disabled={pending} aria-busy={pending} className="shadow-soft">{pending ? "Saving…" : "Save Research Plan"}</Button>
      </div>
    </form>
  );
}

function ResearchPlanPremiseEditor({
  objective,
  hypothesis,
  rationale,
  onObjectiveChange,
  onHypothesisChange,
  onRationaleChange,
}: {
  objective: string;
  hypothesis: string;
  rationale: string;
  onObjectiveChange: (value: string) => void;
  onHypothesisChange: (value: string) => void;
  onRationaleChange: (value: string) => void;
}) {
  const fields = [
    { label: "Objective", name: "objective", value: objective, onChange: onObjectiveChange, placeholder: "What should this Research Plan establish?" },
    { label: "Hypothesis", name: "hypothesis", value: hypothesis, onChange: onHypothesisChange, placeholder: "State the testable expectation." },
    { label: "Rationale", name: "rationale", value: rationale, onChange: onRationaleChange, placeholder: "Why is this design appropriate?" },
  ];

  return <div className="document-premise-fields">
    {fields.map((field) => (
      <label key={field.name} className="block">
        <span className="document-premise-label">{field.label}</span>
        <textarea name={field.name} value={field.value} onChange={(event) => field.onChange(event.target.value)} placeholder={field.placeholder} className="document-premise-editor focus-ring" />
      </label>
    ))}
  </div>;
}
