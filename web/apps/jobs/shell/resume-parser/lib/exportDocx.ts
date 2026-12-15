import type { ExpandedResumeTemplate } from '../templates/types';
import { softTint, stripHash, visibleWidgets } from './exportShared';

export async function toDocx(document: ExpandedResumeTemplate): Promise<Blob> {
  const {
    BorderStyle,
    Document,
    HeadingLevel,
    Packer,
    Paragraph,
    ShadingType,
    TextRun,
    convertInchesToTwip,
  } = await import('docx');
  const theme = document.template.theme;
  const accent = stripHash(theme.accent);
  const ink = stripHash(theme.ink);
  const muted = stripHash(theme.muted);
  const centered =
    document.template.layout === 'centered' ? ({ alignment: 'center' } as const) : {};
  const children: InstanceType<typeof Paragraph>[] = [
    new Paragraph({
      ...centered,
      spacing: { after: 40 },
      children: [
        new TextRun({
          text: document.resume.name || 'Candidate',
          bold: true,
          color: ink,
          size: theme.density === 'compact' ? 36 : 44,
          font: theme.headingFont.split(',')[0]?.trim() || 'Calibri',
        }),
      ],
    }),
  ];

  if (document.resume.headline) {
    children.push(
      new Paragraph({
        ...centered,
        spacing: { after: 60 },
        children: [
          new TextRun({
            text: document.resume.headline,
            color: muted,
            size: 20,
            italics: true,
          }),
        ],
      }),
    );
  }

  if (document.resume.location) {
    children.push(
      new Paragraph({
        ...centered,
        spacing: { after: 120 },
        border: {
          bottom: {
            style: BorderStyle.SINGLE,
            size: 18,
            color: accent,
            space: 8,
          },
        },
        children: [
          new TextRun({
            text: document.resume.location,
            color: muted,
            size: 18,
          }),
        ],
      }),
    );
  } else {
    children.push(
      new Paragraph({
        border: {
          bottom: {
            style: BorderStyle.SINGLE,
            size: 18,
            color: accent,
            space: 4,
          },
        },
        spacing: { after: 160 },
        children: [],
      }),
    );
  }

  for (const widget of visibleWidgets(document)) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 220, after: 80 },
        border: {
          bottom: {
            style: BorderStyle.SINGLE,
            size: 6,
            color: accent,
            space: 4,
          },
        },
        children: [
          new TextRun({
            text: widget.label.toUpperCase(),
            bold: true,
            color: accent,
            size: 18,
            font: theme.headingFont.split(',')[0]?.trim() || 'Calibri',
            characterSpacing: 40,
          }),
        ],
      }),
    );

    for (const block of widget.blocks) {
      if (block.kind === 'paragraph') {
        children.push(
          new Paragraph({
            spacing: { after: 80 },
            children: [new TextRun({ text: block.text, color: ink, size: 20 })],
          }),
        );
      } else if (block.kind === 'list') {
        if (widget.id === 'skills') {
          children.push(
            new Paragraph({
              spacing: { after: 80 },
              children: block.items.flatMap((item, index) => [
                new TextRun({
                  text: ` ${item} `,
                  color: ink,
                  size: 17,
                  shading: {
                    type: ShadingType.CLEAR,
                    fill: softTint(theme.accent, 0.84),
                  },
                }),
                ...(index < block.items.length - 1 ? [new TextRun({ text: '  ' })] : []),
              ]),
            }),
          );
        } else if (widget.id === 'contact' || widget.id === 'languages') {
          children.push(
            new Paragraph({
              spacing: { after: 60 },
              children: [
                new TextRun({
                  text: block.items.join(' · '),
                  color: ink,
                  size: 19,
                }),
              ],
            }),
          );
        } else {
          children.push(
            ...block.items.map(
              (item) =>
                new Paragraph({
                  text: item,
                  bullet: { level: 0 },
                }),
            ),
          );
        }
      } else {
        for (const entry of block.entries) {
          children.push(
            new Paragraph({
              spacing: { before: 80, after: 20 },
              children: [
                new TextRun({
                  text: entry.title,
                  bold: true,
                  color: ink,
                  size: 21,
                }),
                ...(entry.meta
                  ? [
                      new TextRun({
                        text: `    ${entry.meta}`,
                        color: muted,
                        italics: true,
                        size: 18,
                      }),
                    ]
                  : []),
              ],
            }),
          );
          if (entry.subtitle) {
            children.push(
              new Paragraph({
                spacing: { after: 40 },
                children: [new TextRun({ text: entry.subtitle, color: muted, size: 18 })],
              }),
            );
          }
          children.push(
            ...entry.details.map(
              (detail) =>
                new Paragraph({
                  text: detail,
                  bullet: { level: 0 },
                }),
            ),
          );
        }
      }
    }
  }

  return Packer.toBlob(
    new Document({
      sections: [
        {
          properties: {
            page: {
              margin: {
                top: convertInchesToTwip(0.7),
                bottom: convertInchesToTwip(0.7),
                left: convertInchesToTwip(0.75),
                right: convertInchesToTwip(0.75),
              },
            },
          },
          children,
        },
      ],
    }),
  );
}
