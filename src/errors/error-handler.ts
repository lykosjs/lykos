import { isHttpException } from './exceptions/http-exception'
import { HttpError } from './http-error'

export class ErrorHandler {
  static handle(error: unknown): Response {
    if (isHttpException(error)) {
      return Response.json(error.toJSON(), {
        status: error.statusCode,
      })
    }

    if (error instanceof HttpError) {
      return Response.json(
        {
          success: false,
          message: error.message,
        },
        {
          status: error.status,
        },
      )
    }

    console.error('[LykosJS] An unexpected error occurred!', error)

    return Response.json(
      {
        success: false,
        message: 'Internal Server Error',
      },
      { status: 500 },
    )
  }
}
