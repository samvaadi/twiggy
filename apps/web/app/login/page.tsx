import { AuthForm } from "@/components/AuthForm";
import { Brand } from "@/components/Brand";

export default function Page() {
  return (
    <main className="auth">
      <section className="auth-intro">
        <Brand />
        <h1>Say what you feel like eating.</h1>
        <p>Genie finds it nearby, checks every dish against your diet and allergies, and orders only after you say yes.</p>
        <p className="quote">“Something spicy under ₹300 in 30 minutes, no peanuts, I’m vegetarian.”</p>
      </section>
      <AuthForm />
    </main>
  );
}
