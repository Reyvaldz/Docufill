const kinds = { text: 'Teks', date: 'Tanggal', select: 'Dropdown', placeholder: 'Placeholder', checkbox: 'Kotak centang', image: 'Gambar' }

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
        <h3 className="font-semibold">Kandidat field ({analysis.candidates.length})</h3>
        {onToggle && <p className="mt-1 text-sm text-slate-600">Centang field yang pemetaannya sudah Anda periksa.</p>}
        {analysis.candidates.length === 0 && <p className="mt-2 text-sm text-slate-600">Belum ada kandidat yang bisa dikonfirmasi.</p>}
        <ul className="mt-3 divide-y rounded-xl border border-slate-200">
          {analysis.candidates.map((field) => (
            <li key={field.id} className="p-3 text-sm">
              <label className="flex items-start gap-3">
                {onToggle && <input type="checkbox" className="mt-1 accent-teal-700" checked={confirmed.includes(field.id)} onChange={() => onToggle(field.id)} />}
                <span className="min-w-0 break-words">
                  <strong>{field.label}</strong>
                  <span className="block text-slate-600">{field.location} · {kinds[field.kind] ?? field.kind}{!onToggle && confirmed.includes(field.id) && ' · Dikonfirmasi'}</span>
                  {field.source && <span className="block text-slate-600">{field.source}: {field.options.join(', ') || 'Daftar kosong'}</span>}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </div>
      {analysis.groups.length > 0 && (
        <details className="rounded-xl border p-4">
          <summary className="cursor-pointer font-semibold">Kandidat tabel dan grup ({analysis.groups.length})</summary>
          <ul className="mt-3 space-y-2 text-sm text-slate-700">{analysis.groups.map((group) => (
            <li key={group.name + group.location}>{group.name} · {group.location}{group.columns && ' · ' + group.columns.join(', ')}</li>
          ))}</ul>
        </details>
      )}
      {analysis.sheets?.map((sheet) => (
        <details key={sheet.name} className="rounded-xl border p-4">
          <summary className="cursor-pointer font-semibold">Worksheet {sheet.name}</summary>
          <dl className="mt-3 grid gap-2 break-words text-sm text-slate-700">
            <div><dt className="inline font-medium">Merged cells</dt><dd className="inline"> · {sheet.merges.join(', ') || 'Tidak ada'}</dd></div>
            <div><dt className="inline font-medium">Rumus</dt><dd className="inline"> · {sheet.formulas.join(', ') || 'Tidak ada'}</dd></div>
            <div><dt className="inline font-medium">Kandidat total</dt><dd className="inline"> · {sheet.totals.join(', ') || 'Tidak ada'}</dd></div>
            <div><dt className="inline font-medium">Area cetak</dt><dd className="inline"> · {sheet.printArea || 'Tidak ditentukan'}</dd></div>
            <div>{sheet.drawings} bagian gambar · {sheet.conditionalFormatting} blok conditional formatting</div>
          </dl>
          {sheet.validations.length > 0 && <ul className="mt-3 space-y-1 break-words text-sm text-slate-700">
            {sheet.validations.map((item, index) => <li key={index}>{item.locations} · {item.source ?? 'Sumber belum dikenali'} · {item.options.join(', ') || item.formula}</li>)}
          </ul>}
        </details>
      ))}
    </section>
  )
}
