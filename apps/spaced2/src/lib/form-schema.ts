import { z } from "zod/mini";

function cardSide(label: string) {
  return z
    .string()
    .check(z.minLength(1, label + " is required."), z.maxLength(20000, label + " is too long."));
}
export const cardContentFormSchema = z.object({
  front: cardSide("Question"),
  back: cardSide("Answer"),
});
export type CardContentFormValues = z.infer<typeof cardContentFormSchema>;

const email = z.email("Invalid email address.");
const password = z
  .string()
  .check(
    z.minLength(8, "Password must be at least 8 characters long."),
    z.maxLength(128, "Password must be less than 128 characters long."),
  );
export const loginFormSchema = z.object({ email, password });
export type LoginFormValues = z.infer<typeof loginFormSchema>;

export const registerFormSchema = z.object({ email, password, confirmPassword: password }).check(
  z.refine((data) => data.password === data.confirmPassword, {
    path: ["confirmPassword"],
    error: "Passwords do not match.",
  }),
);
export type RegisterFormValues = z.infer<typeof registerFormSchema>;

export const verifyOtpFormSchema = z.object({
  pin: z.string().check(z.minLength(8, "Your one-time password must be 8 characters.")),
});
export type VerifyOtpFormValues = z.infer<typeof verifyOtpFormSchema>;

export const deckFormSchema = z.object({
  name: z
    .string()
    .check(
      z.minLength(1, "Name is required."),
      z.maxLength(30, "Name must be less than 30 characters."),
    ),
  description: z.optional(z.string().check(z.maxLength(300, "Description is too long."))),
});
export type DeckFormValues = z.infer<typeof deckFormSchema>;
