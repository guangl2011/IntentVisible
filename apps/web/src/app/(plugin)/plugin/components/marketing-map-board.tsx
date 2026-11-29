import type { Dictionary } from "../../../../lib/plugin/i18n/dictionary";
import type {
  MarketingMapGraphPayload,
  MarketingMapIntentNode,
  MarketingMapPersonaNode,
  MarketingMapScenarioNode,
  MarketingMapUnitNode,
} from "../../../../lib/plugin/types";

/**
 * The Marketing Map board (Deliverable 2): the four-column layout —
 * User Persona / Use Scenario / Search Intent / Optimization Unit —
 * with cards connected left-to-right, per the tryaivisible /marketing
 * reference. Presentational: takes the parsed graph and the dictionary
 * slice; every simulated number (Visibility %, Prompt, Articles) renders
 * under the simulated banner the page owns, and the optimization-unit
 * status banners are the three colors the reference shows.
 *
 * Narrow embedded views fall back to horizontal scroll (`.mm-board`
 * min-widths in globals.css) — the same graceful-degradation choice the
 * dashboard's Marketing Graph panels make.
 */

type MarketingMapCopy = Dictionary["marketingMap"];

function FieldRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="mm-field" data-field={label}>
      <span className="mm-field-label">{label}</span>
      <span className="mm-field-value">{value}</span>
    </div>
  );
}

function Card({
  kind,
  title,
  subtitle,
  children,
}: {
  kind: "persona" | "scenario" | "intent" | "unit";
  title: string;
  subtitle: string;
  children?: React.ReactNode;
}) {
  return (
    <div className={`mm-card mm-card-${kind}`}>
      <div className="mm-card-head">
        <strong className="mm-card-title">{title}</strong>
        <span className="mm-card-kind">{subtitle}</span>
      </div>
      {children}
    </div>
  );
}

function PersonaCard({ persona, t }: { persona: MarketingMapPersonaNode; t: MarketingMapCopy }) {
  return (
    <Card kind="persona" title={persona.name} subtitle={t.columns.persona}>
      <FieldRow label={t.personaFields.coreRole} value={persona.core_role} />
      {persona.anxiety !== undefined ? <FieldRow label={t.personaFields.anxiety} value={persona.anxiety} /> : null}
      {persona.primary_focus !== undefined ? (
        <FieldRow label={t.personaFields.primaryFocus} value={persona.primary_focus} />
      ) : null}
      {persona.cognition_level !== undefined ? (
        <FieldRow label={t.personaFields.cognitionLevel} value={persona.cognition_level} />
      ) : null}
      {persona.price_sensitivity !== undefined ? (
        <FieldRow label={t.personaFields.priceSensitivity} value={persona.price_sensitivity} />
      ) : null}
    </Card>
  );
}

function ScenarioCard({ scenario, t }: { scenario: MarketingMapScenarioNode; t: MarketingMapCopy }) {
  return (
    <Card kind="scenario" title={scenario.name} subtitle={t.columns.scenario}>
      {scenario.key_constraint !== undefined ? (
        <FieldRow label={t.scenarioFields.keyConstraint} value={scenario.key_constraint} />
      ) : null}
      {scenario.decision_window !== undefined ? (
        <FieldRow label={t.scenarioFields.decisionWindow} value={scenario.decision_window} />
      ) : null}
      {scenario.use_environment !== undefined ? (
        <FieldRow label={t.scenarioFields.useEnvironment} value={scenario.use_environment} />
      ) : null}
      {scenario.trigger_situation !== undefined ? (
        <FieldRow label={t.scenarioFields.triggerSituation} value={scenario.trigger_situation} />
      ) : null}
    </Card>
  );
}

function IntentCard({ intent, t }: { intent: MarketingMapIntentNode; t: MarketingMapCopy }) {
  return (
    <Card kind="intent" title={intent.name} subtitle={t.columns.intent}>
      <FieldRow label={t.intentFields.coreNeed} value={intent.core_need} />
      {intent.intent_type !== undefined ? (
        <FieldRow label={t.intentFields.intentType} value={intent.intent_type} />
      ) : null}
      {intent.purchase_intent !== undefined ? (
        <FieldRow label={t.intentFields.purchaseIntent} value={intent.purchase_intent} />
      ) : null}
      {intent.implicit_comparison !== undefined ? (
        <FieldRow label={t.intentFields.implicitComparison} value={intent.implicit_comparison} />
      ) : null}
      {intent.expected_answer_format !== undefined ? (
        <FieldRow label={t.intentFields.expectedAnswerFormat} value={intent.expected_answer_format} />
      ) : null}
    </Card>
  );
}

/** Status-banner text and class — the three reference states. */
export function unitStatusBanner(
  status: MarketingMapUnitNode["status"],
  t: MarketingMapCopy,
): { label: string; className: string } {
  switch (status) {
    case "needs_urgent_optimization":
      return { label: t.statusUrgent, className: "mm-status-urgent" };
    case "needs_optimization":
      return { label: t.statusNeedsWork, className: "mm-status-needs-work" };
    case "performing_well":
      return { label: t.statusPerforming, className: "mm-status-performing" };
  }
}

function UnitCard({ unit, t }: { unit: MarketingMapUnitNode; t: MarketingMapCopy }) {
  const banner = unitStatusBanner(unit.status, t);
  return (
    <Card kind="unit" title={unit.landing_page_url} subtitle={t.unitFields.landingPage}>
      <div className={`mm-status-banner ${banner.className}`} data-testid={`unit-status-${unit.unit_id}`}>
        {banner.label}
      </div>
      <div className="mm-unit-metrics">
        <div className="mm-unit-metric">
          <span className="mm-unit-metric-label">{t.unitFields.visibility}</span>
          <span className="mm-unit-metric-value">{unit.visibility_pct}%</span>
        </div>
        <div className="mm-unit-metric">
          <span className="mm-unit-metric-label">{t.unitFields.prompts}</span>
          <span className="mm-unit-metric-value">{unit.prompt_count}</span>
        </div>
        <div className="mm-unit-metric">
          <span className="mm-unit-metric-label">{t.unitFields.articles}</span>
          <span className="mm-unit-metric-value">{unit.articles_count}</span>
        </div>
      </div>
    </Card>
  );
}

/**
 * Groups the flat graph into per-persona card stacks — the board renders
 * persona → their scenarios → each scenario's intents → that intent's
 * units, so connected cards line up left-to-right. An intent may carry
 * several optimization units (one per landing page) and all render.
 * Personas without scenarios still render (the map must not hide a
 * modeled persona).
 */
export interface PersonaStack {
  persona: MarketingMapPersonaNode;
  scenarios: {
    scenario: MarketingMapScenarioNode;
    intents: { intent: MarketingMapIntentNode; units: MarketingMapUnitNode[] }[];
  }[];
}

export function groupPersonaStacks(graph: MarketingMapGraphPayload): PersonaStack[] {
  const unitsByIntent = new Map<string, MarketingMapUnitNode[]>();
  for (const unit of graph.optimization_units) {
    const units = unitsByIntent.get(unit.intent_id);
    unitsByIntent.set(unit.intent_id, units === undefined ? [unit] : [...units, unit]);
  }
  return graph.personas.map((persona) => ({
    persona,
    scenarios: graph.scenarios
      .filter((scenario) => scenario.persona_id === persona.persona_id)
      .map((scenario) => ({
        scenario,
        intents: graph.intents
          .filter((intent) => intent.scenario_id === scenario.scenario_id)
          .map((intent) => ({ intent, units: unitsByIntent.get(intent.intent_id) ?? [] })),
      })),
  }));
}

export function MarketingMapBoard({ graph, t }: { graph: MarketingMapGraphPayload; t: MarketingMapCopy }) {
  const stacks = groupPersonaStacks(graph);
  return (
    <div className="mm-board" data-testid="marketing-map-board" data-map-version={graph.map_version}>
      <div className="mm-column" data-testid="mm-column-persona">
        <h3 className="mm-column-head">{t.columns.persona}</h3>
        {stacks.map((stack) => (
          <PersonaCard key={stack.persona.persona_id} persona={stack.persona} t={t} />
        ))}
      </div>
      <div className="mm-column" data-testid="mm-column-scenario">
        <h3 className="mm-column-head">{t.columns.scenario}</h3>
        {stacks.flatMap((stack) =>
          stack.scenarios.map((entry) => (
            <ScenarioCard key={entry.scenario.scenario_id} scenario={entry.scenario} t={t} />
          )),
        )}
      </div>
      <div className="mm-column" data-testid="mm-column-intent">
        <h3 className="mm-column-head">{t.columns.intent}</h3>
        {stacks.flatMap((stack) =>
          stack.scenarios.flatMap((entry) =>
            entry.intents.map(({ intent }) => <IntentCard key={intent.intent_id} intent={intent} t={t} />),
          ),
        )}
      </div>
      <div className="mm-column" data-testid="mm-column-unit">
        <h3 className="mm-column-head">{t.columns.unit}</h3>
        {stacks.flatMap((stack) =>
          stack.scenarios.flatMap((entry) =>
            entry.intents.flatMap(({ units }) =>
              units.map((unit) => <UnitCard key={unit.unit_id} unit={unit} t={t} />),
            ),
          ),
        )}
      </div>
    </div>
  );
}
