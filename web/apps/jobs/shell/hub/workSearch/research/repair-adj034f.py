# One-time repair of the IDES ADJ034F template bundled at assets/il-adj034f.pdf.
#
# The original download (ides.illinois.gov, Rev. 09/2011) ships with a corrupt
# AcroForm: the /Fields tree points at an orphaned duplicate set of widget
# dictionaries, while the real widgets (the ones viewers render) live only in
# each page's /Annots. pdf-lib cannot flatten such a form ("Could not find page
# for PDFRef ..."), and appearances written to the orphan set would be invisible
# in real viewers. This script rebuilds /Fields from the page annotations:
# merged field+widget annots are used directly, and multi-widget fields
# (lstname, idssn, print, Save) get their /Kids re-pointed at the page annots.
#
# The source may also carry a previous user's saved entries (/V values and
# rendered /AP appearance streams) — the bundled template must be BLANK, so
# every stored value and appearance is stripped as well.
#
# Usage: PYTHONPATH=<pypdf dir> python3 repair-adj034f.py <input.pdf> <output.pdf>
import sys

from pypdf import PdfWriter
from pypdf.generic import ArrayObject, NameObject

src, dst = sys.argv[1], sys.argv[2]
writer = PdfWriter(clone_from=src)

parents = {}
merged = []
for page in writer.pages:
    for annot in (page.get('/Annots') or []):
        obj = annot.get_object()
        if obj.get('/Subtype') != '/Widget':
            continue
        for key in ('/V', '/DV', '/AP'):
            if key in obj:
                del obj[NameObject(key)]
        parent = obj.raw_get('/Parent') if '/Parent' in obj else None
        if parent is None:
            merged.append(annot)
            continue
        pobj = parent.get_object()
        for key in ('/V', '/DV'):
            if key in pobj:
                del pobj[NameObject(key)]
        parents.setdefault(id(pobj), (parent, []))[1].append(annot)

fields = ArrayObject()
for parent, kids in parents.values():
    parent.get_object()[NameObject('/Kids')] = ArrayObject(kids)
    fields.append(parent)
fields.extend(merged)

writer._root_object['/AcroForm'][NameObject('/Fields')] = fields

with open(dst, 'wb') as f:
    writer.write(f)
print(f'rebuilt {len(fields)} fields -> {dst}')
