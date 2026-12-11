import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  from?: string;
}

export interface EmailSendResult {
  messageId: string;
  accepted: string[];
}

export interface Mailer {
  send(message: EmailMessage): Promise<EmailSendResult>;
}

export interface MemoryMailer extends Mailer {
  readonly sent: EmailMessage[];
  clear: () => void;
}

export interface SmtpConfig {
  host?: string;
  port?: number;
  secure?: boolean;
  user?: string;
  pass?: string;
  from?: string;
}

const DEFAULT_FROM = "Déviation — Mairie de Château-Landon <ne-pas-repondre@chateau-landon.fr>";

/**
 * In-memory mailer for unit tests and local development without an SMTP server.
 */
export function createMemoryMailer(defaultFrom: string = DEFAULT_FROM): MemoryMailer {
  const sent: EmailMessage[] = [];
  let counter = 0;

  return {
    sent,
    clear: () => {
      sent.length = 0;
    },
    send: async (message: EmailMessage): Promise<EmailSendResult> => {
      counter += 1;
      const stored: EmailMessage = {
        ...message,
        from: message.from ?? defaultFrom,
      };
      sent.push(stored);
      return {
        messageId: `<memory-${counter}@deviation.local>`,
        accepted: [stored.to],
      };
    },
  };
}

/**
 * Creates a Nodemailer-backed SMTP mailer from explicit config or environment variables.
 * When `SMTP_HOST` is unset (e.g. dev mode), falls back to Nodemailer's non-network JSON transport.
 */
export function createSmtpMailer(config: SmtpConfig = {}): Mailer {
  const host = config.host ?? process.env.SMTP_HOST;
  const port = config.port ?? Number.parseInt(process.env.SMTP_PORT ?? "587", 10);
  const secure =
    config.secure ?? (process.env.SMTP_SECURE === "true" || process.env.SMTP_SECURE === "1");
  const user = config.user ?? process.env.SMTP_USER;
  const pass = config.pass ?? process.env.SMTP_PASS;
  const defaultFrom = config.from ?? process.env.SMTP_FROM ?? DEFAULT_FROM;

  let transporter: Transporter;
  if (host) {
    transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: user ? { user, pass: pass ?? "" } : undefined,
    });
  } else {
    transporter = nodemailer.createTransport({
      jsonTransport: true,
    });
  }

  return {
    send: async (message: EmailMessage): Promise<EmailSendResult> => {
      const info = await transporter.sendMail({
        from: message.from ?? defaultFrom,
        to: message.to,
        subject: message.subject,
        text: message.text,
      });
      return {
        messageId: String(info.messageId ?? ""),
        accepted: [message.to],
      };
    },
  };
}

export interface MagicLinkEmailParams {
  to: string;
  loginUrl: string;
  expiresMinutes?: number;
}

/**
 * Builds the French magic-link sign-in email (`specs/content-fr.md` §4, REQ-SEC-01).
 */
export function buildMagicLinkEmail(params: MagicLinkEmailParams): EmailMessage {
  const minutes = params.expiresMinutes ?? 15;
  return {
    to: params.to,
    subject: "Connexion à Déviation — Château-Landon",
    text: [
      "Bonjour,",
      "",
      "Voici votre lien de connexion à l'application Déviation :",
      "",
      params.loginUrl,
      "",
      `Ce lien est à usage unique et valable ${minutes} minutes.`,
      "Si vous n'avez pas demandé ce lien, vous pouvez ignorer cet e-mail.",
      "",
      "Déviation, Mairie de Château-Landon",
    ].join("\n"),
  };
}

export interface ApprovalRequestEmailParams {
  to: string;
  authorName: string;
  eventName: string;
  /** Short date for subject, e.g. "sam. 12 avr." or "12 avril 2027" */
  shortDate: string;
  /** Full formatted event date range, e.g. "samedi 12 avril 2027, 6 h – 19 h" */
  dateRange: string;
  closureCount: number;
  detourCount: number;
  ackedAlertCount: number;
  approvalUrl: string;
}

/**
 * Builds the French approval request email matching `specs/content-fr.md` §7 verbatim (REQ-WF-02).
 */
export function buildApprovalRequestEmail(params: ApprovalRequestEmailParams): EmailMessage {
  return {
    to: params.to,
    subject: `À valider : ${params.eventName}, ${params.shortDate}`,
    text: [
      "Bonjour,",
      "",
      `${params.authorName} a préparé le plan de circulation de l'événement « ${params.eventName} » (${params.dateRange}).`,
      "",
      `${params.closureCount} rues fermées, ${params.detourCount} déviations, ${params.ackedAlertCount} alertes vérifiées.`,
      "",
      `Consulter et valider : ${params.approvalUrl}`,
      "",
      "Déviation, Mairie de Château-Landon",
    ].join("\n"),
  };
}

export interface ReturnEventEmailParams {
  to: string;
  validatorName: string;
  eventName: string;
  dateRange: string;
  comment: string;
  eventUrl: string;
}

/**
 * Builds the French email sent to the event author when a valideur returns an event with a comment (REQ-WF-03).
 */
export function buildReturnEmail(params: ReturnEventEmailParams): EmailMessage {
  return {
    to: params.to,
    subject: `Modifications demandées : ${params.eventName}`,
    text: [
      "Bonjour,",
      "",
      `${params.validatorName} a renvoyé le plan de circulation de l'événement « ${params.eventName} » (${params.dateRange}) en brouillon.`,
      "",
      "Commentaire :",
      params.comment,
      "",
      `Modifier l'événement : ${params.eventUrl}`,
      "",
      "Déviation, Mairie de Château-Landon",
    ].join("\n"),
  };
}
