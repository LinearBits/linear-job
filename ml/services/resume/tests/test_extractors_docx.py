from __future__ import annotations

import io

from docx import Document
from docx.oxml import OxmlElement
from docx.shared import Inches

from linearml_resume.extractors import default_extractors
from linearml_resume.extractors.office import DOCX_MEDIA_TYPE


def _extract_word(document) -> str:
    output = io.BytesIO()
    document.save(output)
    return default_extractors().extract("resume.docx", DOCX_MEDIA_TYPE, output.getvalue())[1].text


def test_docx_preserves_first_page_contact_table_before_the_resume_body() -> None:
    document = Document()
    section = document.sections[0]
    section.different_first_page_header_footer = True
    table = section.first_page_header.add_table(rows=1, cols=2, width=Inches(6))
    table.cell(0, 0).text = "Jordan Lee"
    table.cell(0, 1).text = "jordan@example.com"
    section.first_page_footer.paragraphs[0].text = "Page one footer"
    document.add_heading("Experience")
    document.add_paragraph("Platform Engineer")

    text = _extract_word(document)

    assert text.index("Jordan Lee") < text.index("Experience") < text.index("Page one footer")
    assert text.index("jordan@example.com") < text.index("Experience")


def test_docx_retains_block_and_inline_content_controls() -> None:
    document = Document()
    content = OxmlElement("w:sdtContent")
    control = OxmlElement("w:sdt")
    control.append(content)
    content.append(document.add_heading("Experience")._p)
    document.element.body.insert(0, control)
    paragraph = document.add_paragraph("Senior ")
    inline_content = OxmlElement("w:sdtContent")
    inline_control = OxmlElement("w:sdt")
    inline_control.append(inline_content)
    inline_content.append(paragraph.add_run("Platform Engineer")._r)
    paragraph._p.append(inline_control)

    text = _extract_word(document)

    assert "Experience" in text
    assert "Senior Platform Engineer" in text


def test_docx_merged_cells_are_read_once_and_nested_cells_are_preserved() -> None:
    document = Document()
    table = document.add_table(rows=2, cols=3)
    table.cell(0, 0).merge(table.cell(1, 1)).text = "Foundation Skills"
    nested = table.cell(0, 2).add_table(rows=1, cols=1)
    nested.cell(0, 0).text = "PostgreSQL replication"

    text = _extract_word(document)

    assert text.count("Foundation Skills") == 1
    assert "PostgreSQL replication" in text


def test_docx_extracts_textboxes_once_with_clean_reading_order_whitespace() -> None:
    from lxml import etree

    mc_ns = "http://schemas.openxmlformats.org/markup-compatibility/2006"
    w_ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    wps_ns = "http://schemas.microsoft.com/office/word/2010/wordprocessingShape"
    v_ns = "urn:schemas-microsoft-com:vml"

    document = Document()
    document.add_heading("Jordan Lee", level=1)
    p = document.add_paragraph("Summary intro")

    alt = etree.SubElement(p.add_run()._r, f"{{{mc_ns}}}AlternateContent")
    choice = etree.SubElement(alt, f"{{{mc_ns}}}Choice")
    drawing = etree.SubElement(choice, f"{{{w_ns}}}drawing")
    txbx = etree.SubElement(drawing, f"{{{wps_ns}}}txbx")
    txbx_content = etree.SubElement(txbx, f"{{{w_ns}}}txbxContent")
    tp1 = etree.SubElement(txbx_content, f"{{{w_ns}}}p")
    tr1 = etree.SubElement(tp1, f"{{{w_ns}}}r")
    tt1 = etree.SubElement(tr1, f"{{{w_ns}}}t")
    tt1.text = "SkillsSidebar"
    tp2 = etree.SubElement(txbx_content, f"{{{w_ns}}}p")
    tr2 = etree.SubElement(tp2, f"{{{w_ns}}}r")
    tt2 = etree.SubElement(tr2, f"{{{w_ns}}}t")
    tt2.text = "Rust Go Kubernetes"

    fallback = etree.SubElement(alt, f"{{{mc_ns}}}Fallback")
    pict = etree.SubElement(fallback, f"{{{w_ns}}}pict")
    vtb = etree.SubElement(pict, f"{{{v_ns}}}textbox")
    fb_content = etree.SubElement(vtb, f"{{{w_ns}}}txbxContent")
    fb_p = etree.SubElement(fb_content, f"{{{w_ns}}}p")
    fb_r = etree.SubElement(fb_p, f"{{{w_ns}}}r")
    fb_t = etree.SubElement(fb_r, f"{{{w_ns}}}t")
    fb_t.text = "SkillsSidebar"

    text = _extract_word(document)
    assert "Summary intro" in text
    assert text.count("SkillsSidebar") == 1
    assert "SkillsSidebar\nRust Go Kubernetes" in text
    assert "SkillsSidebarRust" not in text
