import { Lock, Moon, ShieldCheck, Sun, UserCheck, UserPlus } from 'lucide-react';
import { useState } from 'react';
import type { RegisterStudentPayload } from '../services/api';

interface LoginPageProps {
  darkMode: boolean;
  onToggleTheme: () => void;
  onLogin: (payload: { email: string; password: string }) => Promise<void>;
  onRegister: (payload: RegisterStudentPayload) => Promise<void>;
}

type LoginView = 'signin' | 'register';

export function LoginPage({ darkMode, onToggleTheme, onLogin, onRegister }: LoginPageProps) {
  const [view, setView] = useState<LoginView>('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [rollNo, setRollNo] = useState('');
  const [department, setDepartment] = useState('Computer Science');
  const [semester, setSemester] = useState('BSCS-7');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleFormSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (view === 'register' && password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    if (view === 'register' && !/^[A-Za-z0-9 /-]{1,30}$/.test(rollNo.trim())) {
      setError('Enter a valid roll number.');
      return;
    }

    setLoading(true);
    try {
      if (view === 'signin') {
        await onLogin({ email: email.trim(), password });
      } else {
        await onRegister({
          name: name.trim(),
          email: email.trim(),
          password,
          rollNo: rollNo.trim(),
          department: department.trim(),
          semester,
        });
      }
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Unable to continue.');
    } finally {
      setLoading(false);
    }
  }

  function changeView(nextView: LoginView) {
    setView(nextView);
    setError(null);
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <div className="mx-auto flex min-h-screen max-w-6xl flex-col justify-between px-4 py-6 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white">
            SmartAttend University
          </span>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>

        <main className="my-auto grid grid-cols-1 items-center gap-10 py-10 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-6">
            <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900 text-balance sm:text-4xl dark:text-white">
              Attendance and face recognition for your university.
            </h1>
            <p className="max-w-xl text-base leading-relaxed text-slate-600 dark:text-slate-300">
              Sign in with your university account to manage attendance using the connected campus backend.
            </p>
          </div>

          <div className="lg:col-span-6 lg:pl-8">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <ShieldCheck className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                <span>University Identity Portal</span>
              </div>
              <div
                role="tablist"
                aria-label="Account access"
                className="mt-4 grid grid-cols-2 rounded-lg bg-slate-100 p-1 dark:bg-slate-950"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === 'signin'}
                  onClick={() => changeView('signin')}
                  className={`rounded-md px-3 py-2 text-sm font-medium ${
                    view === 'signin'
                      ? 'bg-white text-indigo-700 shadow-xs dark:bg-slate-800 dark:text-indigo-300'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === 'register'}
                  onClick={() => changeView('register')}
                  className={`rounded-md px-3 py-2 text-sm font-medium ${
                    view === 'register'
                      ? 'bg-white text-indigo-700 shadow-xs dark:bg-slate-800 dark:text-indigo-300'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Register Student
                </button>
              </div>

              <h2 className="mt-4 font-display text-xl font-semibold text-slate-900 dark:text-white">
                {view === 'signin' ? 'Sign in to your workspace' : 'Create a student account'}
              </h2>

              <form onSubmit={handleFormSubmit} className="mt-5 space-y-4">
                {view === 'register' && (
                  <>
                    <div>
                      <label htmlFor="register-name" className="block text-sm font-medium text-slate-700 dark:text-slate-200">
                        Full Name
                      </label>
                      <input
                        id="register-name"
                        type="text"
                        autoComplete="name"
                        required
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label htmlFor="register-roll-number" className="block text-sm font-medium text-slate-700 dark:text-slate-200">
                        Roll Number
                      </label>
                      <input
                        id="register-roll-number"
                        type="text"
                        autoComplete="off"
                        maxLength={30}
                        pattern="[A-Za-z0-9 /-]{1,30}"
                        required
                        value={rollNo}
                        onChange={(event) => setRollNo(event.target.value)}
                        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label
                    htmlFor={`${view}-email`}
                    className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                  >
                    University Email
                  </label>
                  <input
                    id={`${view}-email`}
                    type="email"
                    autoComplete="username"
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>

                {view === 'register' && (
                  <>
                  <div>
                    <label htmlFor="register-department" className="block text-sm font-medium text-slate-700 dark:text-slate-200">
                      Department
                    </label>
                    <input
                      id="register-department"
                      type="text"
                      required
                      value={department}
                      onChange={(event) => setDepartment(event.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label htmlFor="register-semester" className="block text-sm font-medium text-slate-700 dark:text-slate-200">
                      Semester
                    </label>
                    <select
                      id="register-semester"
                      required
                      value={semester}
                      onChange={(event) => setSemester(event.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-950"
                    >
                      {Array.from({ length: 8 }, (_, index) => `BSCS-${index + 1}`).map((semesterOption) => (
                        <option key={semesterOption} value={semesterOption}>{semesterOption}</option>
                      ))}
                    </select>
                  </div>
                  </>
                )}

                <div>
                  <label
                    htmlFor={`${view}-password`}
                    className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                  >
                    Password
                  </label>
                  <div className="relative mt-1.5">
                    <input
                      id={`${view}-password`}
                      type="password"
                      autoComplete={view === 'signin' ? 'current-password' : 'new-password'}
                      minLength={view === 'register' ? 8 : undefined}
                      required
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 pr-10 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    <Lock className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  </div>
                </div>

                {view === 'register' && (
                  <div>
                    <label htmlFor="register-confirm-password" className="block text-sm font-medium text-slate-700 dark:text-slate-200">
                      Confirm Password
                    </label>
                    <input
                      id="register-confirm-password"
                      type="password"
                      autoComplete="new-password"
                      minLength={8}
                      required
                      value={confirmPassword}
                      onChange={(event) => setConfirmPassword(event.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                )}

                {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}

                <button
                  type="submit"
                  disabled={loading}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {view === 'signin'
                    ? <UserCheck className="h-4 w-4" />
                    : <UserPlus className="h-4 w-4" />}
                  <span>
                    {loading
                      ? view === 'signin' ? 'Signing in...' : 'Creating account...'
                      : view === 'signin' ? 'Sign In' : 'Register Student'}
                  </span>
                </button>
              </form>
            </div>
          </div>
        </main>

        <footer className="border-t border-slate-200 pt-4 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
          SmartAttend University · Academic Attendance & Compliance Suite
        </footer>
      </div>
    </div>
  );
}
