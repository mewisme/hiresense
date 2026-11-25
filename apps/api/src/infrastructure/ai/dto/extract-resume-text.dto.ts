import type { ResumeTextPageSpan } from '@hiresense/types';

export interface ExtractResumeTextInput {
  file: Buffer;
  filename: string;
  contentType: string;
}

export interface ExtractResumeTextResponse {
  text: string;
  pageCount: number;
  textLength: number;
  warnings: string[];
  pages: ResumeTextPageSpan[];
  links: string[];
}
