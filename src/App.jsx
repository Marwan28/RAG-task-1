import { useState } from 'react'

const STORAGE_KEY = 'rag-file-index'

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()

    reader.onload = () => {
      resolve(reader.result.split(',')[1])
    }

    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

function loadStoredIndex() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    return stored ? JSON.parse(stored) : null
  } catch {
    return null
  }
}

function saveStoredIndex(fileIndex) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(fileIndex))
}

function removeStoredIndex() {
  localStorage.removeItem(STORAGE_KEY)
}

function formatFileSize(size) {
  if (!size) return ''
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

function App() {
  const [selectedFile, setSelectedFile] = useState(null)
  const [indexedFile, setIndexedFile] = useState(() => loadStoredIndex())
  const [question, setQuestion] = useState('')
  const [loading, setLoading] = useState(false)
  const [loadingText, setLoadingText] = useState('')
  const [messages, setMessages] = useState(() => [
    {
      role: 'ai',
      text: loadStoredIndex() ? 'Saved PDF is ready.' : 'Upload a PDF first.',
    },
  ])
  const canAsk = Boolean(indexedFile && question.trim() && !loading)

  async function handleUpload(event) {
    event.preventDefault()

    if (!selectedFile || loading) return

    const uploadForm = event.currentTarget
    setLoading(true)
    setLoadingText('Reading the PDF and creating embeddings...')

    try {
      const fileData = await fileToBase64(selectedFile)
      const response = await fetch('/api/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileData,
          fileName: selectedFile.name,
        }),
      })
      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error)
      }

      const fileIndex = {
        ...data,
        fileSize: selectedFile.size,
      }

      try {
        saveStoredIndex(fileIndex)
      } catch {
        throw new Error(
          'The indexed file is too large for localStorage. Try a smaller PDF.',
        )
      }

      setIndexedFile(fileIndex)
      setSelectedFile(null)
      uploadForm.reset()
      setMessages((current) => [
        ...current,
        {
          role: 'ai',
          text: `${fileIndex.fileName} is ready. ${fileIndex.chunkCount} chunks saved.`,
        },
      ])
    } catch (error) {
      setMessages((current) => [
        ...current,
        {
          role: 'ai',
          text: error.message || 'An error occurred while uploading the file.',
        },
      ])
    } finally {
      setLoading(false)
      setLoadingText('')
    }
  }

  async function handleAsk(event) {
    event.preventDefault()

    if (!indexedFile || !question.trim() || loading) return

    const userQuestion = question.trim()
    setMessages((current) => [...current, { role: 'user', text: userQuestion }])
    setQuestion('')
    setLoading(true)
    setLoadingText('Searching the saved chunks and generating an answer...')

    try {
      const response = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: userQuestion,
          chunks: indexedFile.chunks,
        }),
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error)
      }

      setMessages((current) => [
        ...current,
        {
          role: 'ai',
          text: data.answer,
          similarity: data.similarity,
        },
      ])
    } catch (error) {
      setMessages((current) => [
        ...current,
        {
          role: 'ai',
          text: error.message || 'An error occurred while processing your request.',
        },
      ])
    } finally {
      setLoading(false)
      setLoadingText('')
    }
  }

  function clearIndexedFile() {
    removeStoredIndex()
    setIndexedFile(null)
    setMessages((current) => [
      ...current,
      {
        role: 'ai',
        text: 'Saved file index cleared. Upload another PDF to start a new RAG chat.',
      },
    ])
  }

  return (
    <main className="min-h-screen bg-slate-950 px-4 py-6 text-slate-100">
      <section className="mx-auto grid min-h-[calc(100vh-48px)] max-w-6xl overflow-hidden rounded-lg border border-white/10 bg-slate-900 shadow-2xl md:grid-cols-[340px_1fr]">
        <aside className="border-b border-white/10 bg-slate-900/80 p-6 md:border-b-0 md:border-r">
          <div>
            <p className="text-sm font-semibold text-emerald-300">Task 1</p>
            <h1 className="mt-2 text-3xl font-bold">RAG Chat</h1>
            <p className="mt-3 text-sm leading-6 text-slate-400">
              Upload a PDF, index it once, then ask questions from the saved local index.
            </p>
          </div>

          <form
            className="mt-8 rounded-lg border border-dashed border-slate-600 bg-slate-950/60 p-4"
            onSubmit={handleUpload}
          >
            <label className="block text-sm font-medium text-slate-300" htmlFor="file">
              PDF file
            </label>
            <input
              id="file"
              type="file"
              accept="application/pdf"
              className="mt-3 block w-full cursor-pointer rounded-lg border border-slate-700 bg-slate-900 text-sm text-slate-300 file:mr-4 file:border-0 file:bg-emerald-400 file:px-4 file:py-3 file:font-semibold file:text-slate-950"
              onChange={(event) => setSelectedFile(event.target.files?.[0] || null)}
            />
            {selectedFile && (
              <p className="mt-3 truncate rounded-lg bg-emerald-400/10 px-3 py-2 text-sm text-emerald-200">
                {selectedFile.name} {formatFileSize(selectedFile.size)}
              </p>
            )}
            <button
              className="mt-4 w-full rounded-lg bg-emerald-400 px-4 py-3 text-sm font-bold text-slate-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-40"
              disabled={!selectedFile || loading}
            >
              Upload & index
            </button>
          </form>

          {indexedFile && (
            <div className="mt-4 rounded-lg border border-emerald-400/30 bg-emerald-400/10 p-4">
              <p className="text-sm font-semibold text-emerald-200">Active file</p>
              <p className="mt-2 truncate text-sm text-slate-100">{indexedFile.fileName}</p>
              <p className="mt-2 text-xs leading-5 text-slate-400">
                {indexedFile.chunkCount} chunks stored
                {indexedFile.fileSize ? ` - ${formatFileSize(indexedFile.fileSize)}` : ''}
              </p>
              <button
                className="mt-4 w-full rounded-lg border border-slate-600 px-4 py-2 text-sm font-semibold text-slate-200 transition hover:border-red-300 hover:text-red-200 disabled:cursor-not-allowed disabled:opacity-40"
                disabled={loading}
                onClick={clearIndexedFile}
                type="button"
              >
                Clear saved file
              </button>
            </div>
          )}
        </aside>

        <section className="flex min-w-0 flex-col bg-slate-950">
          <div className="border-b border-white/10 px-6 py-4">
            <h2 className="text-lg font-semibold">Chat with your file</h2>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto overflow-x-hidden p-6">
            {messages.map((message, index) => (
              <div
                className={`w-[520px] max-w-full overflow-hidden rounded-lg px-4 py-3 text-sm leading-6 ${
                  message.role === 'user'
                    ? 'ml-auto bg-emerald-400 text-slate-950'
                    : 'bg-slate-800 text-slate-100'
                }`}
                key={`${message.role}-${index}`}
              >
                <p className="whitespace-pre-wrap wrap-break-word" style={{ overflowWrap: 'anywhere' }}>
                  {message.text}
                </p>
                {typeof message.similarity === 'number' && (
                  <p className="mt-2 text-xs text-slate-400">
                    similarity: {message.similarity.toFixed(3)}
                  </p>
                )}
              </div>
            ))}

            {loading && (
              <div className="max-w-[85%] rounded-lg bg-slate-800 px-4 py-3 text-sm text-slate-300">
                {loadingText}
              </div>
            )}
          </div>

          <form className="border-t border-white/10 p-4" onSubmit={handleAsk}>
            <div className="flex gap-3">
              <input
                className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-4 py-3 text-sm outline-none ring-emerald-400/30 placeholder:text-slate-500 focus:ring-4"
                placeholder={
                  indexedFile ? 'Ask about the uploaded PDF...' : 'Upload a PDF first...'
                }
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
              />
              <button
                className="rounded-lg bg-emerald-400 px-6 py-3 text-sm font-bold text-slate-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-40"
                disabled={!canAsk}
                title={!indexedFile ? 'Upload and index a PDF first' : undefined}
              >
                Ask
              </button>
            </div>
            {!indexedFile && (
              <p className="mt-2 text-xs text-slate-500">
                Upload and index a PDF to enable Ask.
              </p>
            )}
          </form>
        </section>
      </section>
    </main>
  )
}

export default App
