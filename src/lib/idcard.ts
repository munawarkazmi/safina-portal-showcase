import { CREST_SVG, esc } from "./print";
import { photoUrl } from "./photos";
import { fmtDate, fmtRoll } from "./types";

export interface IdCardData {
  name: string;
  roll_no: number | null | undefined;
  roll_year: number | null | undefined;
  course: string;      // course · batch, e.g. "The Foundation Course · August 2026"
  dob: string | null;  // ISO date
  emergency: string;   // phone
  photo_path: string | null | undefined;
}

// Prints a standard credit-card sized (85.6 x 54 mm) student ID.
// The same card is shown digitally on the student's My account page.
export async function openIdCard(d: IdCardData) {
  const photo = await photoUrl(d.photo_path);
  const w = window.open("", "_blank");
  if (!w) { alert("Please allow pop-ups to download the ID card."); return; }
  const row = (l: string, v: string) => v
    ? `<div class="row"><span class="k">${l}</span><span class="v">${esc(v)}</span></div>` : "";
  w.document.write(`<!doctype html>
<html><head><meta charset="utf-8"><title>Student ID · ${esc(d.name)}</title>
<style>
  @page { size: auto; margin: 12mm; }
  * { box-sizing: border-box; margin: 0; padding: 0;
      -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font-family: 'Segoe UI', Arial, sans-serif; background: #eef1f5; padding: 24px; display: flex; flex-direction: column; align-items: center; gap: 18px; }
  .card { width: 85.6mm; height: 54mm; border-radius: 3.2mm; overflow: hidden; background: linear-gradient(150deg, #143a63, #0f2f52 55%, #0a2340); color: #f4ead2; position: relative; box-shadow: 0 10px 30px rgba(7,24,41,.35); display: flex; flex-direction: column; }
  .band { display: flex; align-items: center; gap: 2.4mm; padding: 2.6mm 3.4mm 2mm; border-bottom: 0.5mm solid #c8a24c; }
  .band svg { width: 11mm; height: auto; }
  .band .t1 { font-family: Georgia, serif; font-weight: bold; font-size: 3.6mm; letter-spacing: .06em; color: #d8b74e; }
  .band .t2 { font-size: 2.1mm; letter-spacing: .22em; text-transform: uppercase; color: #9fb0c2; }
  .body { flex: 1; display: flex; gap: 3mm; padding: 2.6mm 3.4mm; }
  .photo { width: 19mm; height: 23mm; border-radius: 1.6mm; object-fit: cover; border: 0.4mm solid #c8a24c; background: #f3ecd8; }
  .photo-blank { width: 19mm; height: 23mm; border-radius: 1.6mm; border: 0.4mm solid #c8a24c; background: #1d4471; display: flex; align-items: center; justify-content: center; color: #c8a24c; font-size: 6mm; font-family: Georgia, serif; }
  .who { flex: 1; min-width: 0; }
  .name { font-family: Georgia, serif; font-size: 3.9mm; font-weight: bold; color: #fff; margin-bottom: 0.6mm; }
  .roll { display: inline-block; font-size: 2.7mm; font-weight: bold; letter-spacing: .1em; color: #0f2f52; background: #d8b74e; border-radius: 2mm; padding: 0.5mm 2mm; margin-bottom: 1.6mm; }
  .row { display: flex; gap: 1.6mm; font-size: 2.5mm; line-height: 1.55; }
  .row .k { width: 13mm; flex: none; letter-spacing: .08em; text-transform: uppercase; color: #9fb0c2; font-size: 2mm; padding-top: 0.35mm; }
  .row .v { color: #f4ead2; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .foot { display: flex; justify-content: space-between; align-items: center; font-size: 2mm; color: #9fb0c2; padding: 1.4mm 3.4mm; border-top: 0.25mm solid rgba(200,162,76,.5); }
  .foot b { color: #d8b74e; letter-spacing: .06em; }
  .hint { font-size: 12px; color: #5f6f80; text-align: center; max-width: 340px; }
  @media print { body { background: #fff; padding: 0; } .hint { display: none; } }
</style></head>
<body>
  <div class="card">
    <div class="band">
      ${CREST_SVG}
      <div><div class="t1">SAFINA INTERNATIONAL</div><div class="t2">Student identity card</div></div>
    </div>
    <div class="body">
      ${photo ? `<img class="photo" src="${photo}">` : `<div class="photo-blank">◆</div>`}
      <div class="who">
        <div class="name">${esc(d.name)}</div>
        <div class="roll">${esc(fmtRoll(d.roll_no, d.roll_year) || "—")}</div>
        ${row("Course", d.course)}
        ${row("Born", d.dob ? fmtDate(d.dob) : "")}
        ${row("Contact", d.emergency)}
      </div>
    </div>
    <div class="foot"><span>Multan, Pakistan</span><b>portal.safinainternational.com</b></div>
  </div>
  <p class="hint">Use your browser's print dialog to print or save as PDF. Choose "Actual size" so the card prints at real ID-card size. If the card comes out white, tick "Background graphics" in the print dialog.</p>
  <script>window.onload = function(){ setTimeout(function(){ window.print(); }, ${photo ? 400 : 100}); };</script>
</body></html>`);
  w.document.close();
}
