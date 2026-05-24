import OpenAI from 'openai'
import dotenv from 'dotenv'
import similarity from 'compute-cosine-similarity'
import pdfParse from 'pdf-parse/lib/pdf-parse.js'
import zlib from 'zlib'

dotenv.config()

const EMBEDDING_MODEL = 'text-embedding-3-small'
const CHAT_MODEL = process.env.OPENAI_CHAT_MODEL || 'gpt-4o-mini'

function getOpenai() {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error('OPENAI_API_KEY is missing. Please add it to your .env file.')
  }

  return new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
  })
}

async function readPDF(fileData) {
  const dataBuffer = Buffer.from(fileData, 'base64')

  try {
    const data = await pdfParse(dataBuffer)
    return data.text
  } catch (error) {
    const fallbackText = extractCompressedPdfText(dataBuffer)

    if (fallbackText.trim()) {
      return fallbackText
    }

    throw error
  }
}

function decodeAscii85(input) {
  const cleanInput = input.replace(/\s/g, '').replace(/~>$/, '')
  const bytes = []

  for (let index = 0; index < cleanInput.length; index += 5) {
    let chunk = cleanInput.slice(index, index + 5)
    const originalLength = chunk.length

    if (originalLength < 5) {
      chunk = chunk.padEnd(5, 'u')
    }

    let value = 0
    for (const char of chunk) {
      value = value * 85 + (char.charCodeAt(0) - 33)
    }

    const decoded = [
      (value >>> 24) & 255,
      (value >>> 16) & 255,
      (value >>> 8) & 255,
      value & 255,
    ]

    bytes.push(...decoded.slice(0, Math.max(originalLength - 1, 0)))
  }

  return Buffer.from(bytes)
}

function decodePdfString(value) {
  return value
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\n')
    .replace(/\\t/g, ' ')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\')
}

function extractTextFromPdfContent(content) {
  return Array.from(content.matchAll(/\((?:\\.|[^\\()])*\)\s*Tj/g))
    .map(([match]) => match.replace(/\)\s*Tj$/, '').slice(1))
    .map(decodePdfString)
    .join(' ')
}

function extractCompressedPdfText(dataBuffer) {
  const pdfContent = dataBuffer.toString('binary')
  const streams = Array.from(
    pdfContent.matchAll(/<<[\s\S]*?ASCII85Decode[\s\S]*?FlateDecode[\s\S]*?>>\s*stream\r?\n([\s\S]*?)endstream/g),
  )

  return streams
    .map(([, stream]) => {
      try {
        const ascii85 = stream.replace(/~>[\s\S]*$/, '~>')
        const inflated = zlib.inflateSync(decodeAscii85(ascii85))
        return extractTextFromPdfContent(inflated.toString('latin1'))
      } catch {
        return ''
      }
    })
    .filter(Boolean)
    .join('\n')
}

function chunkText(text, chunkSize = 700, chunkOverlap = 120) {
  const cleanText = text.replace(/\s+/g, ' ').trim()
  const chunks = []

  for (let i = 0; i < cleanText.length; i += chunkSize - chunkOverlap) {
    const chunk = cleanText.slice(i, i + chunkSize).trim()

    if (chunk) {
      chunks.push(chunk)
    }
  }

  return chunks
}

async function getEmbedding(openai, text) {
  const response = await openai.embeddings.create({
    input: text,
    model: EMBEDDING_MODEL,
  })

  return response.data[0].embedding
}

export async function createFileIndex({ fileData, fileName }) {
  const openai = getOpenai()
  const pdfText = await readPDF(fileData)

  if (!pdfText.trim()) {
    throw new Error('No readable text was found in this PDF.')
  }

  const chunks = chunkText(pdfText)

  if (chunks.length === 0) {
    throw new Error('Could not split the PDF into readable chunks.')
  }

  const embeddedChunks = []
  for (let index = 0; index < chunks.length; index += 1) {
    const chunk = chunks[index]
    const embedding = await getEmbedding(openai, chunk)
    embeddedChunks.push({
      id: index,
      text: chunk,
      embedding,
    })
  }

  return {
    fileName,
    chunkCount: embeddedChunks.length,
    textLength: pdfText.length,
    createdAt: new Date().toISOString(),
    chunks: embeddedChunks,
  }
}

export async function answerQuestion({ question, chunks }) {
  if (!question?.trim()) {
    throw new Error('question is required')
  }

  if (!Array.isArray(chunks) || chunks.length === 0) {
    throw new Error('No indexed file data found. Please upload a PDF first.')
  }

  const openai = getOpenai()
  const questionEmbedding = await getEmbedding(openai, question)
  const scores = chunks.map((item) => {
    const similarityScore = similarity(questionEmbedding, item.embedding)
    return {
      id: item.id,
      text: item.text,
      score: similarityScore,
    }
  })

  scores.sort((a, b) => b.score - a.score)
  const topChunks = scores.slice(0, 3)
  const context = topChunks
    .map((chunk, index) => `Chunk ${index + 1}:\n${chunk.text}`)
    .join('\n\n')

  const answer = await openai.chat.completions.create({
    model: CHAT_MODEL,
    messages: [
      {
        role: 'system',
        content:
          "Answer only using the provided context. If the answer is not in the context, say: I don't know from the uploaded file.",
      },
      {
        role: 'user',
        content: `Context:\n${context}\n\nQuestion:\n${question}`,
      },
    ],
  })

  return {
    answer: answer.choices[0].message.content,
    similarity: topChunks[0].score,
    matches: topChunks.map(({ id, score, text }) => ({
      id,
      score,
      preview: text.slice(0, 160),
    })),
  }
}
