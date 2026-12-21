import { tidyResumeText } from '@/platform/api/resumesApi';
import { safeEmailLink, safePhoneLink, safeWebLink } from '../resume-parser/lib/links';
import type { ResumeMapping, ResumeTextAlignment } from './data/resumesApi';
import type { ResumeEditTarget, ResumeTemplateEditor } from './customize/editorModel';
import { InlineResumeText } from './InlineResumeText';
import type { TemplatePageLook } from './templates/templateLook';
import {
  BASE_THEME,
  editableTargetProps,
  joinHeaderItems,
  targetClass,
  type HeaderItem,
} from './ResumeTemplateParts';

interface ResumeTemplateHeaderProps {
  contact: ResumeMapping['contact'];
  look: TemplatePageLook;
  serifLayout: boolean;
  headerAlignment?: ResumeTextAlignment | undefined;
  redactContact: boolean;
  /** Email, phone and web addresses open; only where the page is read, not edited. */
  linkContact?: boolean;
  editor?: ResumeTemplateEditor | undefined;
}

const CONTACT_LINK: Partial<Record<string, (value: string) => string | null>> = {
  email: safeEmailLink,
  phone: safePhoneLink,
};

function ContactText({ text, href }: { text: string; href?: string | null | undefined }) {
  if (!href) return text;
  const web = href.startsWith('http');
  return (
    <a
      href={href}
      className="resume-template__contact-link"
      {...(web ? { target: '_blank', rel: 'noopener noreferrer nofollow' } : {})}
    >
      {text}
    </a>
  );
}

export function ResumeTemplateHeader({
  contact,
  look,
  serifLayout,
  headerAlignment,
  redactContact,
  linkContact = false,
  editor,
}: ResumeTemplateHeaderProps) {
  const t = BASE_THEME;
  const headline = tidyResumeText(contact.headline);
  const tagline = tidyResumeText(contact.tagline);
  const headerTarget: ResumeEditTarget = { kind: 'header' };
  const linkValues = editor
    ? contact.links?.length > 0
      ? contact.links
      : ['']
    : (contact.links ?? []).map(tidyResumeText).filter(Boolean);
  const contactFields = [
    ['email', contact.email, 'Email'],
    ['phone', contact.phone, 'Phone'],
    ['location', contact.location, 'Location'],
  ] as const;
  const contactOrder = look.contactOrder;
  const orderedContactFields = contactOrder
    ? [...contactFields].sort(
        (a, b) => (contactOrder.indexOf(a[0]) + 1 || 99) - (contactOrder.indexOf(b[0]) + 1 || 99),
      )
    : serifLayout
      ? [...contactFields].reverse()
      : contactFields;
  const contactItems: HeaderItem[] = orderedContactFields
    .filter(([, value]) => editor || tidyResumeText(value))
    .map(([field, value, label]) => ({
      key: field,
      node: editor ? (
        <InlineResumeText
          value={value}
          path={['contact', field]}
          target={headerTarget}
          label={label.toLowerCase()}
          editor={editor}
          placeholder={label}
        />
      ) : (
        <ContactText
          text={tidyResumeText(value)}
          href={linkContact ? CONTACT_LINK[field]?.(value) : null}
        />
      ),
    }));
  const linkItems: HeaderItem[] = linkValues.map((link, index) => ({
    key: `link-${index}-${link}`,
    node: editor ? (
      <InlineResumeText
        value={link}
        path={['contact', 'links', index]}
        target={headerTarget}
        label={`link ${index + 1}`}
        editor={editor}
        placeholder="Portfolio or profile link"
      />
    ) : (
      <ContactText text={link} href={linkContact ? safeWebLink(link) : null} />
    ),
  }));
  // One contact line keeps the links where the file printed them.
  const linksAt = contactOrder?.indexOf('links') ?? -1;
  const oneLineContact =
    linksAt < 0
      ? [...contactItems, ...linkItems]
      : [
          ...contactItems.filter((item) => {
            const at = contactOrder!.indexOf(item.key);
            return at >= 0 && at < linksAt;
          }),
          ...linkItems,
          ...contactItems.filter((item) => {
            const at = contactOrder!.indexOf(item.key);
            return at < 0 || at > linksAt;
          }),
        ];

  return (
    <header
      {...editableTargetProps(editor, headerTarget, 'Contact header')}
      className={`resume-template__header resume-template__editable-target ${t.header}${targetClass(editor, headerTarget)}`}
      style={{
        ...((look.headerAlign ?? headerAlignment)
          ? { textAlign: look.headerAlign ?? headerAlignment }
          : {}),
      }}
    >
      {/* An h2: the preview sits inside a page that owns the one h1. */}
      <h2 className={`resume-template__name ${t.name}`}>
        {editor ? (
          <InlineResumeText
            value={contact.name}
            path={['contact', 'name']}
            target={headerTarget}
            label="name"
            editor={editor}
            placeholder="Your Name"
          />
        ) : (
          contact.name || 'Your Name'
        )}
      </h2>
      {(editor || headline) && (
        <p className={`resume-template__headline ${t.headline}`}>
          {editor ? (
            <InlineResumeText
              value={contact.headline ?? ''}
              path={['contact', 'headline']}
              target={headerTarget}
              label="headline"
              editor={editor}
              placeholder="Headline"
            />
          ) : (
            headline
          )}
        </p>
      )}
      {(editor || tagline) && (
        <p className={`resume-template__tagline ${t.tagline}`}>
          {editor ? (
            <InlineResumeText
              value={contact.tagline ?? ''}
              path={['contact', 'tagline']}
              target={headerTarget}
              label="tagline"
              editor={editor}
              placeholder="Tagline"
            />
          ) : (
            tagline
          )}
        </p>
      )}
      {redactContact ? (
        <p className={`resume-template__contact ${t.contact} italic`}>
          Contact details available from the résumé owner
        </p>
      ) : serifLayout || look.contactSeparator ? (
        contactItems.length + linkItems.length > 0 && (
          <p className={`resume-template__contact ${t.contact}`}>
            {joinHeaderItems(oneLineContact, ` ${look.contactSeparator ?? '|'} `)}
          </p>
        )
      ) : (
        <>
          <p className={`resume-template__contact ${t.contact}`}>
            {joinHeaderItems(contactItems, ' · ')}
          </p>
          {linkItems.length > 0 && (
            <p className={`resume-template__links ${t.links}`}>
              {joinHeaderItems(linkItems, ' · ')}
            </p>
          )}
        </>
      )}
    </header>
  );
}
