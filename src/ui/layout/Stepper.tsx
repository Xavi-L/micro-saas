import { useBatchStore } from '../../store/useBatchStore';
import type { WorkflowStep } from '../../core/types';

interface StepDefinition {
  id: WorkflowStep;
  label: string;
}

const STEPS: ReadonlyArray<StepDefinition> = [
  { id: 'import', label: 'Import' },
  { id: 'split', label: 'Split & Mark' },
  { id: 'review', label: 'Review SKUs' },
  { id: 'export', label: 'Export' },
];

/** Horizontal 4-step workflow navigator; disabled until a batch has photos. */
export function Stepper() {
  const activeStep = useBatchStore((state) => state.activeStep);
  const hasPhotos = useBatchStore((state) => Object.keys(state.photosById).length > 0);
  const setActiveStep = useBatchStore((state) => state.setActiveStep);
  const activeIndex = STEPS.findIndex((step) => step.id === activeStep);

  return (
    <nav aria-label="Workflow steps" className="flex items-center gap-1">
      {STEPS.map((step, index) => {
        const isActive = step.id === activeStep;
        const isComplete = index < activeIndex;
        const tone = isActive
          ? 'bg-neutral-900 text-white'
          : isComplete
            ? 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
            : 'text-neutral-500 hover:bg-neutral-100';

        return (
          <div key={step.id} className="flex items-center gap-1">
            {index > 0 && <span aria-hidden="true" className="h-px w-3 bg-neutral-300" />}
            <button
              type="button"
              disabled={!hasPhotos}
              aria-current={isActive ? 'step' : undefined}
              onClick={() => setActiveStep(step.id)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${tone}`}
            >
              <span className="tabular-nums">{index + 1}.</span> {step.label}
            </button>
          </div>
        );
      })}
    </nav>
  );
}
