import { useMemo, useState } from 'react';
import { ChevronDownIcon, PencilLineIcon } from 'lucide-react';
import {
  renderTemplate,
  resolveTemplateValues,
  templateVariables,
  type TemplateValues,
  type TemplateVariable,
} from '@linearbits/shared/templates';
import { TemplateFields } from '@linearbits/shared/templates/ui';
import { bracketPlaceholders } from './cover-letters/letterPlaceholders';
import { sampleVariables } from './templates/sampleVariables';
import { STANDARD_VARIABLES } from './templates/templateVariables';

interface Filling {
  /** The text with its gaps still open. */
  readonly source: string;
  readonly typed: TemplateValues;
  /** The text as this form last wrote it. Anything else was typed by hand. */
  readonly shown: string;
}

const NOTHING_KNOWN: TemplateValues = {};

const start = (value: string): Filling => ({ source: value, typed: {}, shown: value });

/** What each key was called when it came from the older `{{role}}` and `[[job title]]` forms. */
const KNOWN_AS: Readonly<Record<string, string>> = {
  job_title: 'role',
  first_name: 'contact',
  your_name: 'myName',
};

/** Offer what the screen knows as a ready answer. It is never written in without a click. */
function withKnown(variable: TemplateVariable, known: TemplateValues): TemplateVariable {
  const value = known[KNOWN_AS[variable.key] ?? variable.key]?.trim();
  return value ? { ...variable, options: [{ value }, ...(variable.options ?? [])] } : variable;
}

/**
 * Every gap left in a text, as one form that fills the text while you type. The
 * text stays the person's: once they change it by hand, only the gaps that are
 * still there are asked for.
 */
export function TemplateFieldGuide({
  value,
  onChange,
  known = NOTHING_KNOWN,
}: {
  value: string;
  onChange: (value: string) => void;
  /** The role, company and names the screen knows, offered as ready answers. */
  known?: TemplateValues;
}) {
  const [filling, setFilling] = useState(() => start(value));
  const current = value === filling.shown ? filling : start(value);
  const { source, typed } = current;

  // `[Company Name]` is a gap too: the server refuses it like the others.
  const single = useMemo(
    () => bracketPlaceholders(source).filter((token) => !token.startsWith('[[')),
    [source],
  );
  const template = useMemo(
    () => single.reduce((text, token) => text.replaceAll(token, `[${token}]`), source),
    [single, source],
  );
  const variables = useMemo(() => {
    const payload = { subject: '', body: template };
    return templateVariables({
      payload,
      variables: [...STANDARD_VARIABLES, ...sampleVariables(payload, [])],
    }).map((variable) => withKnown({ ...variable, group: undefined }, known));
  }, [known, template]);
  if (variables.length === 0) return null;

  const resolved = resolveTemplateValues({ variables, typed });
  const left = variables.filter((item) => !resolved[item.key]?.value.trim()).length;
  const fill = (key: string, answer: string) => {
    const next = { ...typed, [key]: answer };
    const shown = single.reduce(
      (text, token) => text.replaceAll(`[${token}]`, token),
      renderTemplate(template, next, { variables, missing: 'keep' }),
    );
    setFilling({ source, typed: next, shown });
    onChange(shown);
  };

  return (
    <details
      open
      className="group mt-3 rounded-lg border border-[var(--jobs-hairline)] bg-[var(--jobs-muted-fill)]"
    >
      <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-1.5 text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] [&::-webkit-details-marker]:hidden">
        <PencilLineIcon className="size-3.5 shrink-0 text-ink3" aria-hidden />
        <span className="font-medium text-ink">Fill in the details</span>
        <span aria-live="polite" className="min-w-0 flex-1 text-[12px] text-ink3">
          {left > 0 ? `${left} of ${variables.length} left` : 'All filled in'}
        </span>
        <ChevronDownIcon
          className="size-3.5 shrink-0 text-ink3 transition-transform group-open:rotate-180 motion-reduce:transition-none"
          aria-hidden
        />
      </summary>
      <TemplateFields
        variables={variables}
        resolved={resolved}
        onChange={fill}
        className="border-t border-[var(--jobs-hairline)] p-3"
      />
    </details>
  );
}
