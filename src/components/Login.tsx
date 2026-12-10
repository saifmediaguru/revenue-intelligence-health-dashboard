import { useState } from "react";

export function Login({ onSubmit, error, busy }: { onSubmit: (password: string) => void; error?: string; busy: boolean }) {
  const [password, setPassword] = useState("");
  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <form
        className="w-full max-w-sm rounded-xl border border-slate-800 bg-slate-900 p-6"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(password);
        }}
      >
        <h1 className="text-lg font-semibold text-slate-100">Revenue Intelligence API Health</h1>
        <p className="mt-1 text-sm text-slate-400">Enter the dashboard password to continue.</p>
        <input
          type="password"
          autoFocus
          aria-label="Dashboard password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="mt-4 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none focus:border-sky-500"
          placeholder="Dashboard password"
        />
        {error && <p className="mt-2 text-sm text-rose-300">{error}</p>}
        <button
          type="submit"
          disabled={busy || !password}
          className="mt-4 w-full rounded-md bg-sky-600 px-3 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50"
        >
          {busy ? "Checking..." : "Open dashboard"}
        </button>
      </form>
    </div>
  );
}
