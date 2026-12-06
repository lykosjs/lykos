import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test'
import { createLoggerMiddleware } from '../../../src/middleware/logger-middleware'
import { HttpError } from '../../../src/errors/http-error'
import { HttpMethodEnum } from '../../../src/types/method'
import type { Context, Reply } from '../../../src'
import { TooManyRequestsException } from '../../../dist'
import { BadRequestException } from '../../../dist'

describe('loggerMiddleware', () => {
  const originalConsoleLog = console.log
  const originalConsoleError = console.error

  let logMock: ReturnType<typeof mock>
  let errorMock: ReturnType<typeof mock>

  beforeEach(() => {
    logMock = mock(() => {})
    errorMock = mock(() => {})
    console.log = logMock as unknown as typeof console.log
    console.error = errorMock as unknown as typeof console.error
  })

  afterEach(() => {
    console.log = originalConsoleLog
    console.error = originalConsoleError
  })

  const createContext = (method: string = HttpMethodEnum.GET, path: string = '/users'): Context =>
    ({
      method,
      path,
    }) as Context

  const createReply = (): Reply => ({}) as Reply

  const createNext = (response: Response = Response.json({ success: true })) =>
    mock(async () => response)

  const execute = (ctx: Context, next: () => Promise<Response>) =>
    createLoggerMiddleware()(ctx, createReply(), next)

  /** Returns the last line printed with console.log (the request summary line). */
  const lastLogLine = (): string => {
    const calls = logMock.mock.calls
    return String(calls[calls.length - 1]?.[0] ?? '')
  }

  describe('successful responses', () => {
    it('should return the same response from next', async () => {
      const response = Response.json({ success: true })

      const result = await execute(createContext(), createNext(response))

      expect(result).toBe(response)
    })

    it('should log method, path and status for a 200 response', async () => {
      await execute(createContext(HttpMethodEnum.GET, '/users'), createNext())

      const line = lastLogLine()

      expect(logMock).toHaveBeenCalledTimes(1)
      expect(line).toContain('GET')
      expect(line).toContain('/users')
      expect(line).toContain('200')
    })

    it('should log the status of a 201 response', async () => {
      await execute(
        createContext(HttpMethodEnum.POST, '/users'),
        createNext(Response.json({ success: true }, { status: 201 })),
      )

      const line = lastLogLine()

      expect(line).toContain('POST')
      expect(line).toContain('201')
    })

    it('should log the status of a 4xx response returned normally', async () => {
      await execute(
        createContext(HttpMethodEnum.GET, '/users/1'),
        createNext(Response.json({ success: false }, { status: 404 })),
      )

      expect(lastLogLine()).toContain('404')
      expect(errorMock).not.toHaveBeenCalled()
    })

    it('should not print a stack trace for successful responses', async () => {
      await execute(createContext(), createNext())

      expect(errorMock).not.toHaveBeenCalled()
    })

    it('should call next exactly once', async () => {
      const next = createNext()

      await execute(createContext(), next)

      expect(next).toHaveBeenCalledTimes(1)
    })

    it('should include the request duration in milliseconds', async () => {
      await execute(createContext(), createNext())

      expect(lastLogLine()).toMatch(/\d+\.\d{2}ms/)
    })

    it('should include an ISO timestamp', async () => {
      await execute(createContext(), createNext())

      expect(lastLogLine()).toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/)
    })
  })

  describe('HttpError', () => {
    it('should log the real status of a thrown HttpError instead of 500', async () => {
      const error = new HttpError(401, 'Token is invalid or expired')

      await expect(
        execute(createContext(HttpMethodEnum.GET, '/api/auth/me'), async () => {
          throw error
        }),
      ).rejects.toBe(error)

      const line = lastLogLine()

      expect(line).toContain('/api/auth/me')
      expect(line).toContain('401')
      expect(line).not.toContain('500')
    })

    it('should not print a stack trace for a 4xx HttpError', async () => {
      await expect(
        execute(createContext(), async () => {
          throw new HttpError(404, 'Not Found')
        }),
      ).rejects.toThrow('Not Found')

      expect(errorMock).not.toHaveBeenCalled()
    })

    it('should print a stack trace for a 5xx HttpError', async () => {
      const error = new HttpError(503, 'Service Unavailable')

      await expect(
        execute(createContext(), async () => {
          throw error
        }),
      ).rejects.toBe(error)

      expect(errorMock).toHaveBeenCalledTimes(1)
      expect(errorMock.mock.calls[0]).toContain(error)
      expect(lastLogLine()).toContain('503')
    })
  })

  describe('HttpException', () => {
    it('should log 400 for a BadRequestException', async () => {
      const error = new BadRequestException({
        success: false,
        message: 'Invalid email or password',
      })

      await expect(
        execute(createContext(HttpMethodEnum.POST, '/api/auth/login'), async () => {
          throw error
        }),
      ).rejects.toBe(error)

      const line = lastLogLine()

      expect(line).toContain('POST')
      expect(line).toContain('/api/auth/login')
      expect(line).toContain('400')
      expect(line).not.toContain('500')
      expect(errorMock).not.toHaveBeenCalled()
    })

    it('should log 429 for a TooManyRequestsException', async () => {
      await expect(
        execute(createContext(HttpMethodEnum.POST, '/api/auth/login'), async () => {
          throw new TooManyRequestsException({
            success: false,
            message: 'Too many login attempts.',
            retryAfter: 1800,
          })
        }),
      ).rejects.toBeDefined()

      expect(lastLogLine()).toContain('429')
      expect(errorMock).not.toHaveBeenCalled()
    })
  })

  describe('unexpected errors', () => {
    it('should log 500 and print the error for a generic Error', async () => {
      const error = new Error('Something exploded')

      await expect(
        execute(createContext(HttpMethodEnum.GET, '/api/users'), async () => {
          throw error
        }),
      ).rejects.toBe(error)

      expect(errorMock).toHaveBeenCalledTimes(1)
      expect(errorMock.mock.calls[0]).toContain(error)
      expect(lastLogLine()).toContain('500')
    })

    it('should log 500 for a thrown non-Error value', async () => {
      await expect(
        execute(createContext(), async () => {
          throw 'string failure'
        }),
      ).rejects.toBe('string failure')

      expect(lastLogLine()).toContain('500')
      expect(errorMock).toHaveBeenCalledTimes(1)
    })
  })

  describe('error propagation', () => {
    it('should rethrow the original error so outer handlers can process it', async () => {
      const error = new BadRequestException({ success: false, message: 'Bad input' })

      await expect(
        execute(createContext(), async () => {
          throw error
        }),
      ).rejects.toBe(error)
    })

    it('should always print the summary line even when next throws', async () => {
      await expect(
        execute(createContext(), async () => {
          throw new HttpError(401, 'Unauthorized')
        }),
      ).rejects.toBeDefined()

      expect(logMock).toHaveBeenCalledTimes(1)
    })
  })

  describe('factory', () => {
    it('should create independent middleware instances', async () => {
      const first = createLoggerMiddleware()
      const second = createLoggerMiddleware()

      expect(first).not.toBe(second)

      await first(createContext(), createReply(), createNext())
      await second(createContext(), createReply(), createNext())

      expect(logMock).toHaveBeenCalledTimes(2)
    })
  })
})
