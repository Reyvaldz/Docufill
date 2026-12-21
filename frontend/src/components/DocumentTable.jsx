import { Copy as CopyIcon, Eye, FileText, Pencil, Trash2 } from 'lucide-react'

export default function DocumentTable({
  documents,
  onDelete,
  onEdit,
  onCopy,
  onPreviewFolder,
  deletingDocumentId,
  openingDocumentId,
}) {
  if (!documents.length) {
    return (
      <div className="workspace-empty">
        <FileText size={23} aria-hidden="true" />
        <p className="text-sm font-medium text-slate-600">Belum ada dokumen.</p>
      </div>
    )
  }

  return (
    <>
      <p className="workspace-table-hint text-xs text-slate-600">Geser tabel untuk melihat kolom tindakan.</p>
      <div className="workspace-table overflow-x-auto" role="region" aria-label="Daftar dokumen" tabIndex={0}>
        <table className="min-w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-slate-500">
              <th scope="col">Nama dokumen</th>
              <th scope="col">Divisi</th>
              <th scope="col">Template</th>
              <th scope="col">Tindakan</th>
            </tr>
          </thead>
          <tbody>
            {documents.map((item) => (
              <tr key={item.id} className="border-b border-slate-100 last:border-b-0">
                <td className="py-3 pr-4 font-medium text-slate-800">
                  {item.name}
                  {item.folder_name && (
                    <span className="mt-1 block text-xs font-normal text-slate-500">
                      Folder: {item.folder_name}
                    </span>
                  )}
                </td>
                <td className="py-3 pr-4 text-slate-600">{item.category || 'Finance'}</td>
                <td className="py-3 pr-4 text-slate-600">
                  {item.template_name || 'Reimbursement Form'}
                </td>
                <td className="py-3">
                  <div className="space-y-2">
                    {item.folder_name && (
                      <div className="flex items-center gap-2 text-sm">
                        <button
                          type="button"
                          disabled={openingDocumentId === item.id}
                          onClick={() => onPreviewFolder(item)}
                          className="inline-flex items-center gap-1.5 text-slate-700 disabled:opacity-50"
                        >
                          <Eye size={14} />
                          Lihat folder
                        </button>
                      </div>
                    )}
                    {item.file_path?.toLowerCase().endsWith('.xlsx') && (
                      <div className="flex flex-wrap items-center gap-3 text-sm">
                        <button
                          type="button"
                          disabled={openingDocumentId === item.id}
                          onClick={() => onEdit(item)}
                          className="inline-flex items-center gap-1.5 text-slate-700 disabled:opacity-50"
                        >
                          <Pencil size={14} />
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={openingDocumentId === item.id}
                          onClick={() => onCopy(item)}
                          className="inline-flex items-center gap-1.5 text-slate-700 disabled:opacity-50"
                        >
                          <CopyIcon size={14} />
                          Copy
                        </button>
                        <button
                          type="button"
                          disabled={deletingDocumentId === item.id}
                          onClick={() => onDelete(item)}
                          className="inline-flex items-center gap-1.5 text-red-700 disabled:opacity-50"
                        >
                          <Trash2 size={14} />
                          {deletingDocumentId === item.id ? 'Deleting…' : 'Delete'}
                        </button>
                      </div>
                    )}
                    {!item.file_path?.toLowerCase().endsWith('.xlsx') && (
                      <button
                        type="button"
                        disabled={deletingDocumentId === item.id}
                        onClick={() => onDelete(item)}
                        className="inline-flex items-center gap-1.5 text-sm text-red-700 disabled:opacity-50"
                      >
                        <Trash2 size={14} />
                        {deletingDocumentId === item.id ? 'Deleting…' : 'Delete'}
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
