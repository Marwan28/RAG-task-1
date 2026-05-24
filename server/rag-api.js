import { answerQuestion, createFileIndex } from './rag.js'

async function readBody(req) {
  let body = ''

  for await (const chunk of req) {
    body += chunk
  }

  return JSON.parse(body)
}

function send(res, statusCode, data) {
  res.statusCode = statusCode
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify(data))
}

function getClientError(error) {
  const message = error.message || 'Something went wrong'

  if (message.includes('Incorrect API key') || message.includes('401')) {
    return 'OpenAI API key is invalid. Update OPENAI_API_KEY in your .env file.'
  }

  if (message.includes('OPENAI_API_KEY')) {
    return message
  }

  if (message.includes('bad XRef') || message.includes('Invalid PDF')) {
    return 'Could not read this PDF. Try another PDF file.'
  }

  return message
}

export function ragApiPlugin() {
  return {
    name: 'rag-api',
    configureServer(server) {
      server.middlewares.use('/api/ask', async (req, res, next) => {
        if (req.method !== 'POST') {
          next()
          return
        }

        try {
          const body = await readBody(req)
          const result = await answerQuestion(body)
          send(res, 200, result)
        } catch (error) {
          send(res, 500, {
            error: getClientError(error),
          })
        }
      })

      server.middlewares.use('/api/upload', async (req, res, next) => {
        if (req.method !== 'POST') {
          next()
          return
        }

        try {
          const body = await readBody(req)
          const result = await createFileIndex(body)
          send(res, 200, result)
        } catch (error) {
          send(res, 500, {
            error: getClientError(error),
          })
        }
      })
    },
  }
}
