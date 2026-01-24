
import React, { useState, useEffect } from 'react';
import Timer from './components/Timer';
import { Task, ProductivityStats } from './types';
import { 
  getAISuggestions, 
  getBestFocusTask, 
  FocusRecommendation, 
  getQuickTip, 
  speakGuidance 
} from './services/geminiService';
import { supabase, isSupabaseConfigured } from './services/supabase';
import { Auth } from './components/Auth';

const App: React.FC = () => {
  const [session, setSession] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskEnergy, setNewTaskEnergy] = useState<'low' | 'medium' | 'high'>('medium');
  const [isSuggesting, setIsSuggesting] = useState(false);
  const [isDeciding, setIsDeciding] = useState(false);
  const [recommendation, setRecommendation] = useState<FocusRecommendation | null>(null);
  const [aiUsageCount, setAiUsageCount] = useState(0);
  const [yesterdayScore, setYesterdayScore] = useState(0);
  const [plan, setPlan] = useState<'free' | 'pro'>('free');
  const [isFocusMode, setIsFocusMode] = useState(false);
  const [hoverTip, setHoverTip] = useState<{id: string, text: string} | null>(null);

  const [stats, setStats] = useState<ProductivityStats>({
    tasksCompleted: 0,
    focusSessions: 0,
    totalFocusMinutes: 0,
    dailyScore: 0
  });

  // 1. Initial Session Check with Auto-Demo Fallback
  useEffect(() => {
    const initAuth = async () => {
      if (!isSupabaseConfigured()) {
        console.warn("Supabase credentials missing. Defaulting to Demo Protocol.");
        checkForDemoSession();
        setLoading(false);
        return;
      }

      try {
        const { data: { session: realSession }, error } = await supabase.auth.getSession();
        if (error) throw error;
        if (realSession) {
          setSession(realSession);
        } else {
          checkForDemoSession();
        }
      } catch (err) {
        console.error("Connection failed. Activating Demo Protocol.");
        checkForDemoSession();
      } finally {
        setLoading(false);
      }
    };

    const checkForDemoSession = () => {
      const demoSession = localStorage.getItem('focura_demo_session');
      if (demoSession) {
        setSession(JSON.parse(demoSession));
      }
    };

    initAuth();

    if (isSupabaseConfigured()) {
      const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, realSession) => {
        if (realSession) setSession(realSession);
      });
      return () => subscription.unsubscribe();
    }
  }, []);

  // 2. Data Fetching
  useEffect(() => {
    if (!session) return;
    const fetchData = async () => {
      const isDemo = session.user.id.startsWith('demo-user');
      const today = new Date().toISOString().split('T')[0];

      if (isDemo) {
        const savedTasks = localStorage.getItem(`focura_tasks_${session.user.id}`);
        if (savedTasks) setTasks(JSON.parse(savedTasks));
        const savedStats = localStorage.getItem(`focura_stats_${session.user.id}_${today}`);
        if (savedStats) setStats(JSON.parse(savedStats));
        const savedPlan = localStorage.getItem(`focura_plan_${session.user.id}`);
        if (savedPlan) setPlan(savedPlan as 'free' | 'pro');
        return;
      }

      try {
        const { data: taskData } = await supabase.from('tasks').select('*').order('created_at', { ascending: false });
        if (taskData) setTasks(taskData as Task[]);

        const { data: sub } = await supabase.from('subscriptions').select('status').eq('user_id', session.user.id).eq('status', 'active').maybeSingle();
        setPlan(sub ? 'pro' : 'free');

        const { data: profile } = await supabase.from('profiles').select('ai_uses_today').single();
        if (profile) setAiUsageCount(profile.ai_uses_today);

        const { data: scoreData } = await supabase.from('daily_scores').select('*').eq('date', today).single();
        if (scoreData) {
          setStats({
            tasksCompleted: scoreData.tasks_completed,
            focusSessions: scoreData.focus_sessions,
            totalFocusMinutes: 0, 
            dailyScore: scoreData.score
          });
        }

        const yesterday = new Date();
        yesterday.setDate(yesterday.getDate() - 1);
        const { data: yestData } = await supabase.from('daily_scores').select('score').eq('date', yesterday.toISOString().split('T')[0]).single();
        if (yestData) setYesterdayScore(yestData.score);
      } catch (err) {
        console.warn("Project unreachable. Using local cache.");
      }
    };
    fetchData();
  }, [session]);

  // 3. Score Logic: Score = (tasks_completed × 10) + (focus_sessions × 15)
  const syncDailyScore = async (currentTasks: Task[], currentSessions: number) => {
    if (!session) return;
    const completedCount = currentTasks.filter(t => t.completed).length;
    const newScore = (completedCount * 10) + (currentSessions * 15);
    const today = new Date().toISOString().split('T')[0];

    const newStats = { ...stats, tasksCompleted: completedCount, focusSessions: currentSessions, dailyScore: newScore };
    setStats(newStats);

    const isDemo = session.user.id.startsWith('demo-user');
    if (isDemo) {
      localStorage.setItem(`focura_tasks_${session.user.id}`, JSON.stringify(currentTasks));
      localStorage.setItem(`focura_stats_${session.user.id}_${today}`, JSON.stringify(newStats));
    } else if (isSupabaseConfigured()) {
      try {
        await supabase.from('daily_scores').upsert({
          user_id: session.user.id,
          date: today,
          tasks_completed: completedCount,
          focus_sessions: currentSessions,
          score: newScore
        }, { onConflict: 'user_id,date' });
      } catch (e) {
        console.warn("Score sync failed.");
      }
    }
  };

  const handleUpgrade = async () => {
    setPlan('pro');
    if (session.user.id.startsWith('demo-user')) {
      localStorage.setItem(`focura_plan_${session.user.id}`, 'pro');
    } else if (isSupabaseConfigured()) {
      await supabase.from('subscriptions').upsert({
        user_id: session.user.id,
        status: 'active',
        current_period_end: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
      });
    }
    speakGuidance("Tier 1 authentication successful. Pro reasoning unlocked.");
  };

  const addTask = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!newTaskTitle.trim()) return;
    const newTask: Partial<Task> = {
      user_id: session?.user?.id,
      title: newTaskTitle,
      completed: false,
      priority: 'medium',
      due_date: new Date().toISOString().split('T')[0],
      estimated_time: 25,
      energy_level: 'medium',
    };
    if (session.user.id.startsWith('demo-user')) {
      const finalTask = { ...newTask, id: crypto.randomUUID() } as Task;
      const updated = [finalTask, ...tasks];
      setTasks(updated);
      syncDailyScore(updated, stats.focusSessions);
    } else {
      const { data } = await supabase.from('tasks').insert([newTask]).select().single();
      if (data) {
        const updated = [data, ...tasks];
        setTasks(updated);
        syncDailyScore(updated, stats.focusSessions);
      }
    }
    setNewTaskTitle('');
  };

  const toggleTask = async (id: string) => {
    const task = tasks.find(t => t.id === id);
    if (!task) return;
    const newState = !task.completed;
    const updatedTasks = tasks.map(t => t.id === id ? { ...t, completed: newState } : t);
    setTasks(updatedTasks);
    syncDailyScore(updatedTasks, stats.focusSessions);
    
    if (!session.user.id.startsWith('demo-user') && isSupabaseConfigured()) {
      await supabase.from('tasks').update({ completed: newState }).eq('id', id);
    }
    if (newState) speakGuidance("Objective neutralized.");
  };

  const deleteTask = async (id: string) => {
    const updatedTasks = tasks.filter(t => t.id !== id);
    setTasks(updatedTasks);
    syncDailyScore(updatedTasks, stats.focusSessions);
    if (activeTaskId === id) setActiveTaskId(null);
    if (!session.user.id.startsWith('demo-user') && isSupabaseConfigured()) {
      await supabase.from('tasks').delete().eq('id', id);
    }
  };

  const handleTaskActivation = (task: Task) => {
    setActiveTaskId(task.id);
    speakGuidance(`Deployment for: ${task.title}.`);
  };

  const handleAIPlanner = async () => {
    if (plan === 'free' && aiUsageCount >= 3) { alert("PRO MODULE REQUIRED"); return; }
    setIsSuggesting(true);
    const suggestions = await getAISuggestions(tasks);
    for (const s of suggestions) {
      const nt = { user_id: session?.user?.id, title: s.title || 'Suggested Task', completed: false, priority: (s.priority as any) || 'medium', due_date: new Date().toISOString().split('T')[0], estimated_time: 30, energy_level: 'medium' as const };
      if (!session.user.id.startsWith('demo-user') && isSupabaseConfigured()) {
        const { data } = await supabase.from('tasks').insert([nt]).select().single();
        if (data) setTasks(prev => [data, ...prev]);
      } else {
        setTasks(prev => [{ ...nt, id: crypto.randomUUID() } as Task, ...prev]);
      }
    }
    setIsSuggesting(false);
    setAiUsageCount(prev => prev + 1);
  };

  const handleAIDecision = async () => {
    if (plan === 'free' && aiUsageCount >= 3) { alert("PRO MODULE REQUIRED"); return; }
    setIsDeciding(true);
    const rec = await getBestFocusTask(tasks, newTaskEnergy, 60, {
      completedToday: stats.tasksCompleted,
      focusSessionsToday: stats.focusSessions,
      dailyScore: stats.dailyScore
    }); 
    setRecommendation(rec);
    setIsDeciding(false);
    setAiUsageCount(prev => prev + 1);
  };

  const handleTaskHover = async (task: Task) => {
    if (hoverTip?.id === task.id || task.completed) return;
    const tip = await getQuickTip(task.title);
    setHoverTip({ id: task.id, text: tip });
  };

  const handleSessionComplete = async (duration: number, taskId: string | null) => {
    const newSessionCount = stats.focusSessions + 1;
    syncDailyScore(tasks, newSessionCount);
    
    if (!session.user.id.startsWith('demo-user') && isSupabaseConfigured()) {
      try { await supabase.from('focus_sessions').insert([{ user_id: session.user.id, task_id: taskId, duration, completed: true }]); } catch (e) {}
    }
    speakGuidance("Focus cycle recorded.");
    if (isFocusMode) setIsFocusMode(false);
  };

  const activeTask = tasks.find(t => t.id === activeTaskId) || null;
  const recommendedTask = tasks.find(t => t.id === recommendation?.taskId);

  if (loading) return (
    <div className="min-h-screen bg-[#020617] flex flex-col items-center justify-center gap-4">
      <div className="w-12 h-12 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin"></div>
      <p className="text-[10px] font-black text-slate-500 tracking-[0.4em] uppercase">Syncing Protocols</p>
    </div>
  );

  if (!session) return <Auth />;

  if (isFocusMode) {
    return (
      <div className="min-h-screen bg-[#020617] flex flex-col items-center justify-center p-8 relative overflow-hidden">
        <div className="scanline opacity-10"></div>
        <button onClick={() => setIsFocusMode(false)} className="absolute top-12 left-12 text-slate-500 font-black text-[10px] tracking-[0.4em] uppercase hover:text-white transition-all z-20">Abort</button>
        <div className="max-w-2xl w-full text-center space-y-16 relative z-10">
          <div className="space-y-4">
            <span className="text-indigo-500 text-[10px] font-black uppercase tracking-[0.6em] animate-pulse">Engaging Objective</span>
            <h1 className="text-5xl lg:text-7xl font-black text-white">{activeTask ? activeTask.title : "Absolute Focus"}</h1>
          </div>
          <div className="scale-125 lg:scale-150"><Timer activeTask={activeTask} onSessionComplete={handleSessionComplete} /></div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#020617] text-slate-100 p-6 lg:p-12">
      <div className="max-w-7xl mx-auto space-y-10">
        <header className="flex flex-col md:flex-row justify-between items-start md:items-center pb-8 border-b border-white/5 gap-6">
          <div className="flex items-center gap-6">
            <h1 className="text-5xl font-black tracking-tighter focura-gradient italic">FOCURA</h1>
            <div className={`px-4 py-1.5 rounded-full text-[10px] font-black tracking-[0.2em] border ${plan === 'pro' ? 'bg-amber-500/10 border-amber-500/20 text-amber-500' : 'bg-slate-900 border-white/5 text-slate-500'}`}>
              {plan.toUpperCase()} OPERATOR {session.user.id.startsWith('demo-user') && '• DEMO'}
            </div>
          </div>
          <button onClick={() => { supabase.auth.signOut(); localStorage.removeItem('focura_demo_session'); window.location.reload(); }} className="p-3 rounded-2xl border border-white/5 hover:border-rose-500/30 transition-all bg-slate-900/50">
             <svg className="w-5 h-5 text-slate-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>
          </button>
        </header>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
          <aside className="lg:col-span-4 space-y-8">
            <div className="glass-heavy rounded-[3rem] p-10 border-indigo-500/20 shadow-2xl relative overflow-hidden group">
              <div className="absolute -right-16 -top-16 w-64 h-64 bg-indigo-600/10 blur-[100px]"></div>
              <div className="relative z-10">
                <div className="flex justify-between items-center mb-8">
                  <h3 className="text-[10px] font-black uppercase tracking-[0.4em] text-slate-500">Win Rate</h3>
                  {stats.dailyScore > yesterdayScore && yesterdayScore > 0 && <span className="text-[9px] font-black text-emerald-400 animate-pulse tracking-widest uppercase">Apex Pace</span>}
                </div>
                <div className="text-[9rem] leading-none font-black tracking-tighter tabular-nums mb-8">{stats.dailyScore}</div>
                <div className="grid grid-cols-2 gap-10 pt-4 border-t border-white/5">
                  <SidebarStat label="Wins" value={stats.tasksCompleted} suffix="tasks" />
                  <SidebarStat label="Cycles" value={stats.focusSessions} suffix="units" />
                </div>
              </div>
            </div>

            <div className="glass rounded-[3rem] p-10">
                 <h3 className="text-[10px] font-black uppercase tracking-[0.4em] text-slate-500 mb-8">Focus Engine</h3>
                 <Timer activeTask={activeTask} onSessionComplete={handleSessionComplete} />
                 {activeTask && (
                   <button onClick={() => setIsFocusMode(true)} className="w-full mt-8 py-5 rounded-2xl border border-white/5 hover:border-indigo-500/50 transition-all text-[10px] font-black uppercase tracking-[0.4em] text-slate-400 hover:text-indigo-400">Deploy Protocol</button>
                 )}
            </div>

            {plan === 'free' && (
              <div className="glass rounded-[2.5rem] p-8 border-amber-500/20 bg-amber-500/5 cursor-pointer group hover:bg-amber-500/10 transition-all" onClick={handleUpgrade}>
                <h4 className="text-[10px] font-black uppercase tracking-[0.2em] text-amber-500 mb-2">PRO MODULE</h4>
                <p className="text-xs text-slate-400 mb-6 font-medium leading-relaxed">Unlock Thinking Mode and Search Grounding.</p>
                <div className="flex justify-between text-amber-500 font-black text-[10px] uppercase tracking-widest"><span>Stripe Activate</span><span>$10 / Mo</span></div>
              </div>
            )}
          </aside>

          <main className="lg:col-span-8">
            <div className="glass-heavy rounded-[3.5rem] p-12 h-full flex flex-col shadow-2xl relative min-h-[800px]">
              <div className="scanline opacity-10"></div>
              <div className="flex flex-wrap justify-between items-center gap-8 mb-12 relative z-10">
                <h2 className="text-4xl font-black tracking-tight uppercase italic">Objectives</h2>
                <div className="flex items-center gap-4">
                  <button onClick={handleAIDecision} disabled={isDeciding} className="bg-indigo-600 hover:bg-indigo-500 px-8 py-4 rounded-[1.5rem] font-black text-[10px] uppercase tracking-[0.3em] flex items-center gap-3 transition-all">
                    {isDeciding ? 'Analyzing...' : 'Next Move'}
                  </button>
                  <button onClick={handleAIPlanner} disabled={isSuggesting} className="bg-white hover:bg-slate-200 text-slate-950 px-8 py-4 rounded-[1.5rem] font-black text-[10px] uppercase tracking-[0.3em] transition-all">Planner</button>
                </div>
              </div>

              {recommendation && recommendedTask && (
                <div className="mb-12 p-8 rounded-[2.5rem] bg-indigo-600/10 border-2 border-indigo-500/30 animate-in slide-in-from-top-4 relative z-10">
                  <div className="flex items-center gap-3 mb-2">
                    <span className="bg-indigo-500 text-white text-[9px] font-black px-2 py-0.5 rounded-md uppercase tracking-widest">Strategy Match</span>
                    <h4 className="text-2xl font-black">{recommendedTask.title}</h4>
                  </div>
                  <p className="text-sm text-slate-400 mb-6 italic">"{recommendation.reason}"</p>
                  <button onClick={() => { handleTaskActivation(recommendedTask); setRecommendation(null); setIsFocusMode(true); }} className="w-full bg-indigo-600 hover:bg-indigo-500 py-4 rounded-2xl font-black text-[10px] uppercase tracking-[0.4em]">Engage Strategy</button>
                </div>
              )}

              <div className="bg-slate-900/40 rounded-[2.5rem] p-8 mb-12 border border-white/[0.03] relative z-10">
                <form onSubmit={addTask} className="flex gap-6">
                  <input value={newTaskTitle} onChange={(e) => setNewTaskTitle(e.target.value)} placeholder="Identify protocol..." className="flex-1 bg-transparent border-b-2 border-slate-800 pb-2 text-xl font-bold focus:outline-none focus:border-indigo-600 transition-all placeholder:text-slate-700" />
                  <button type="submit" className="px-8 py-3 bg-white text-slate-950 rounded-xl font-black text-[10px] uppercase tracking-[0.4em] transition-all">Deploy</button>
                </form>
              </div>

              <div className="flex-1 space-y-5 overflow-y-auto custom-scrollbar pr-3 relative z-10">
                {tasks.map(task => (
                  <div key={task.id} onMouseEnter={() => handleTaskHover(task)} className={`group flex items-center gap-8 p-8 rounded-[2.5rem] border-2 transition-all cursor-pointer ${activeTaskId === task.id ? 'bg-indigo-600/10 border-indigo-500/40' : 'bg-slate-900/30 border-white/[0.03] hover:border-white/10'} ${task.completed ? 'opacity-25' : ''}`} onClick={() => !task.completed && handleTaskActivation(task)}>
                    <button onClick={(e) => { e.stopPropagation(); toggleTask(task.id); }} className={`w-12 h-12 rounded-[1.25rem] border-2 flex items-center justify-center transition-all ${task.completed ? 'bg-emerald-500 border-emerald-500' : 'border-slate-800 hover:border-indigo-500'}`}>
                      {task.completed && <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth="4"><path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round"/></svg>}
                    </button>
                    <div className="flex-1 min-w-0">
                      <h4 className={`text-xl font-bold truncate ${task.completed ? 'line-through' : ''}`}>{task.title}</h4>
                      {hoverTip?.id === task.id && !task.completed && <p className="text-[10px] text-indigo-400 font-bold uppercase mt-1 tracking-wider animate-in slide-in-from-left-2 italic">Tip: {hoverTip.text}</p>}
                    </div>
                    <button onClick={(e) => { e.stopPropagation(); deleteTask(task.id); }} className="opacity-0 group-hover:opacity-100 p-2 hover:text-rose-500 transition-all"><svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/></svg></button>
                  </div>
                ))}
              </div>
            </div>
          </main>
        </div>
      </div>
    </div>
  );
};

const SidebarStat = ({ label, value, suffix }: { label: string, value: number, suffix: string }) => (
  <div>
    <p className="text-[9px] font-black uppercase tracking-[0.3em] text-slate-600">{label}</p>
    <div className="flex items-baseline gap-1.5"><span className="text-4xl font-black text-white tabular-nums">{value}</span><span className="text-[8px] font-bold uppercase text-slate-700">{suffix}</span></div>
  </div>
);

export default App;
