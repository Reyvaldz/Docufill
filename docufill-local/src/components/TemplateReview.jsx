import { ChevronDown } from 'lucide-react'

const optionSources = { inline: 'Pilihan dari template', range: 'Pilihan dari lembar Excel', 'named range': 'Pilihan dari rentang bernama' }
const kinds = { text: 'Teks', date: 'Tanggal', select: 'Dropdown', placeholder: 'Isian template', checkbox: 'Kotak centang', image: 'Gambar' }

function fieldLocation(field) {
  return field.location
    .replace(/^word\/document\.xml, /, 'Isi dokumen, ')
    .replace(/^word\/header(\d+)\.xml, /, 'Kepala halaman $1, ')
    .replace(/^word\/footer(\d+)\.xml, /, 'Kaki halaman $1, ')
}

export default function TemplateReview({ analysis, confirmed, onToggle }) {
  return (
    <section className="space-y-4">
      {analysis.warnings.length > 0 && (
        <section className="rounded-xl bg-amber-50 p-4 text-sm text-amber-950">
          <h3 className="font-semibold">Perlu diperiksa</h3>
          <ul className="mt-2 list-disc space-y-1 pl-5">{analysis.warnings.map((warning) => <li className="break-words" key={warning}>{warning}</li>)}</ul>
        </section>
      )}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold">Kolom isian ditemukan ({analysis.candidates.length})</h3>
          {onToggle && <span role="status" className="rounded-full bg-teal-50 px-3 py-1 text-xs font-semibold text-teal-900">{confirmed.length} dipilih</span>}
        </div>
        {onToggle && <p className="mt-1 text-sm text-slate-600">Centang kolom yang sudah sesuai dengan file Anda. Simpan tanpa konfirmasi jika ingin memeriksanya nanti.</p>}
        {analysis.candidates.length === 0 && <p className="mt-2 text-sm text-slate-600">Belum ada kandidat yang bisa dikonfirmasi.</p>}
        {analysis.candidates.length > 0 && <ul className="mt-3 divide-y divide-slate-200 rounded-xl border border-slate-200">
          {analysis.candidates.map((field) => (
            <li key={field.id} className={confirmed.includes(field.id) ? 'bg-teal-50/70' : undefined}>
              <label className={'flex items-start gap-3 p-3 text-sm ' + (onToggle ? 'cursor-pointer hover:bg-teal-50' : '')}>
                {onToggle && <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-teal-700" checked={confirmed.includes(field.id)} onChange={() => onToggle(field.id)} />}
                <span className="min-w-0 break-words">
                  <strong>{field.label}</strong>
                  <span className="block text-slate-600">{fieldLocation(field)} · {kinds[field.kind] ?? field.kind}{!onToggle && confirmed.includes(field.id) && ' · Dikonfirmasi'}</span>
                  {field.source && <span className="block text-slate-600">{optionSources[field.source] ?? field.source}: {field.options.join(', ') || 'Daftar kosong'}</span>}
                </span>
              </label>
            </li>
          ))}
        </ul>}
      </div>
      {analysis.groups.length > 0 && (
        <details className="privacy rounded-xl border border-slate-200 bg-slate-50 p-4">
          <summary>Kandidat tabel dan grup ({analysis.groups.length}) <ChevronDown size={16} className="ml-auto" aria-hidden="true" /></summary>
          <ul className="mt-3 space-y-2 text-sm text-slate-700">{analysis.groups.map((group) => (
            <li key={group.name + group.location}>{group.name} · {group.location}{group.columns && ' · ' + group.columns.join(', ')}</li>
          ))}</ul>
        </details>
      )}
      {analysis.sheets?.map((sheet) => (
        <details key={sheet.name} className="privacy rounded-xl border border-slate-200 bg-slate-50 p-4">
          <summary>Detail lembar Excel · {sheet.name} <ChevronDown size={16} className="ml-auto" aria-hidden="true" /></summary>
          <dl className="mt-3 grid gap-2 break-words text-sm text-slate-700">
            <div><dt className="inline font-medium">Sel yang digabung</dt><dd className="inline"> · {sheet.merges.join(', ') || 'Tidak ada'}</dd></div>
            <div><dt className="inline font-medium">Rumus</dt><dd className="inline"> · {sheet.formulas.join(', ') || 'Tidak ada'}</dd></div>
            <div><dt className="inline font-medium">Kandidat total</dt><dd className="inline"> · {sheet.totals.join(', ') || 'Tidak ada'}</dd></div>
            <div><dt className="inline font-medium">Area cetak</dt><dd className="inline"> · {sheet.printArea || 'Tidak ditentukan'}</dd></div>
            <div>{sheet.drawings} bagian gambar · {sheet.conditionalFormatting} aturan format bersyarat</div>
          </dl>
          {sheet.validations.length > 0 && <ul className="mt-3 space-y-1 break-words text-sm text-slate-700">
            {sheet.validations.map((item, index) => <li key={index}>{item.locations} · {item.source ?? 'Sumber belum dikenali'} · {item.options.join(', ') || item.formula}</li>)}
          </ul>}
        </details>
      ))}
    </section>
  )
}
