import { QuoteForm } from "@/components/QuoteForm";

export default function Home() {
  return (
    <main>
      <h1>Commission Quote</h1>
      <p className="intro">Enter the loan details to generate a commission quote.</p>
      <QuoteForm />
    </main>
  );
}
