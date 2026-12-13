
import express from 'express';
import mongoose from 'mongoose';
import Problem from '../models/Problem.js';
import ProblemMetadata from '../models/ProblemMetadata.js';
import Draft from '../models/Draft.js';
import Submission from '../models/Submission.js';
import User from '../models/User.js';
import { optionalAuth, protect } from '../middleware/auth.js';
import { resolveTestCases } from '../utils/testCaseFetcher.js';
import { getRandomProblem } from '../utils/randomProblem.js';

const router = express.Router();

// ─── Tag List Cache (5-minute TTL) ───
let cachedTags = null;
let cachedTagsAt = 0;
const TAGS_CACHE_TTL_MS = 5 * 60 * 1000;

const TAG_MAP = {
  'arrays': 'Array',
  'array': 'Array',
  'arrays & hashing': 'Hash Table',
  'strings': 'String',
  'string': 'String',
  'stacks,': 'Stack',
  'stacks': 'Stack',
  'stack': 'Stack',
  'dynamic': 'Dynamic Programming',
  'dynamic programming': 'Dynamic Programming',
  'math & geometry': 'Math',
  'math': 'Math',
  'two pointers': 'Two Pointers',
  'binary search': 'Binary Search',
  'bit manipulation': 'Bit Manipulation'
};

async function getNormalizedTags() {
  if (cachedTags && Date.now() - cachedTagsAt < TAGS_CACHE_TTL_MS) {
    return cachedTags;
  }
  const rawTags = await Problem.distinct('tags');
  const normalizedTagsSet = new Set();
  rawTags.forEach(t => {
    if (!t) return;
    const lower = t.trim().toLowerCase();
    if (TAG_MAP[lower]) {
      normalizedTagsSet.add(TAG_MAP[lower]);
    } else {
      const words = lower.split(/\s+/);
      normalizedTagsSet.add(words.map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' '));
    }
  });
  cachedTags = Array.from(normalizedTagsSet).sort();
  cachedTagsAt = Date.now();
  return cachedTags;
}

async function findProblemByIdOrSlug(idOrSlug, populateCategory = false) {
  const filter = mongoose.Types.ObjectId.isValid(idOrSlug)
    ? { _id: idOrSlug }
    : { slug: idOrSlug };
  const q = Problem.findOne(filter);
  return populateCategory ? q.populate('category') : q;
}

async function attachVisibleTestCases(problemData) {
  if (Array.isArray(problemData.visibleTestCases) && problemData.visibleTestCases.length > 0) {
    problemData.testCases = problemData.visibleTestCases.filter(tc => !tc.isHidden);
    return;
  }
  await resolveTestCases(problemData);
  problemData.testCases = (problemData.testCases || []).filter(tc => !tc.isHidden);
}

// @route   GET /api/problems/:id/next
// @desc    Get the next problem by creation order
// @access  Public / Optional Auth
router.get('/:id/next', optionalAuth, async (req, res) => {
  try {
    const current = await findProblemByIdOrSlug(req.params.id);
    if (!current) return res.status(404).json({ message: 'Problem not found' });
    const next = await Problem.findOne({ createdAt: { $gt: current.createdAt }, isCP: current.isCP ? true : { $ne: true } })
      .sort({ createdAt: 1 })
      .populate('category');
    if (!next) return res.status(404).json({ message: 'No next problem' });
    const nextData = next.toObject();
    await attachVisibleTestCases(nextData);
    res.json(nextData);
  } catch (error) {
    console.error('Get next problem error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   GET /api/problems/:id/previous
// @desc    Get the previous problem by creation order
// @access  Public / Optional Auth
router.get('/:id/previous', optionalAuth, async (req, res) => {
  try {
    const current = await findProblemByIdOrSlug(req.params.id);
    if (!current) return res.status(404).json({ message: 'Problem not found' });
    const prev = await Problem.findOne({ createdAt: { $lt: current.createdAt }, isCP: current.isCP ? true : { $ne: true } })
      .sort({ createdAt: -1 })
      .populate('category');
    if (!prev) return res.status(404).json({ message: 'No previous problem' });
    const prevData = prev.toObject();
    await attachVisibleTestCases(prevData);
    res.json(prevData);
  } catch (error) {
    console.error('Get previous problem error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   GET /api/problems
// @desc    Get all problems with user solved status, filters, pagination
// @access  Public / Optional Auth
router.get('/', optionalAuth, async (req, res) => {
  try {
    const { difficulty, tag, search, company, list, status, sort, page, limit: lim } = req.query;

    let query = {};
    if (difficulty) query.difficulty = difficulty;
    if (tag) query.tags = tag;
    if (company) query.companyTags = company;
    if (list) query.lists = list;
    if (search) {
      const escapedSearch = String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (escapedSearch) query.title = { $regex: escapedSearch, $options: 'i' };
    }
    if (req.query.isCP === 'true') query.isCP = true;
    else if (req.query.isCP === 'false') query.isCP = { $ne: true };

    // Pagination
    const pageNum = Math.max(1, parseInt(page) || 1);
    const pageSize = Math.min(parseInt(lim) || 50, 1000);
    const skip = (pageNum - 1) * pageSize;

    // Get user's solved problem IDs BEFORE querying so status pagination & total are exact
    const user = req.user ? await User.findById(req.user._id).select('solvedProblems').lean() : null;
    const solvedObjectIds = (user?.solvedProblems || []).map(sp => sp.problem).filter(Boolean);
    const solvedIds = new Set(solvedObjectIds.map(id => id.toString()));

    if (status === 'solved') {
      query._id = { $in: solvedObjectIds };
    } else if (status === 'unsolved' && solvedObjectIds.length > 0) {
      query._id = { $nin: solvedObjectIds };
    }

    // Sorting
    let sortObj = { createdAt: -1 };
    if (sort === 'difficulty') sortObj = { difficulty: 1, createdAt: -1 };
    else if (sort === 'acceptance') sortObj = { acceptanceRate: -1, createdAt: -1 };
    else if (sort === 'frequency') sortObj = { frequency: -1, createdAt: -1 };

    const [total, rawProblems, allTags] = await Promise.all([
      Problem.countDocuments(query),
      Problem.find(query)
        .select('-testCases -visibleTestCases -functionSignature -hints')
        .sort(sortObj)
        .skip(skip)
        .limit(pageSize)
        .lean(),
      getNormalizedTags(),
    ]);

    const problems = rawProblems.map(p => ({
      ...p,
      solved: solvedIds.has(p._id.toString()),
    }));

    res.json({
      problems,
      pagination: { page: pageNum, limit: pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
      allTags,
    });
  } catch (error) {
    console.error('Get problems error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});


// @route   GET /api/problems/random
// @desc    Get a random problem for match
// @access  Public / Optional Auth
router.get('/random', optionalAuth, async (req, res) => {
  try {
    const { difficulty } = req.query;

    let query = {};
    if (difficulty) {
      query.difficulty = difficulty;
    }

    const problem = await getRandomProblem(query);

    if (!problem) {
      return res.status(404).json({ message: 'No problems found' });
    }

    // Return problem without hidden test cases (fast path via visibleTestCases)
    const problemData = problem.toObject();
    await attachVisibleTestCases(problemData);

    res.json(problemData);
  } catch (error) {
    console.error('Get random problem error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   GET /api/problems/:id/editor-data
// @desc    Single-roundtrip bootstrap for LeetCode editor (problem + metadata + draft + hints)
// @access  Public / Optional Auth
router.get('/:id/editor-data', optionalAuth, async (req, res) => {
  try {
    const problem = await findProblemByIdOrSlug(req.params.id, true);
    if (!problem) {
      return res.status(404).json({ message: 'Problem not found' });
    }

    const problemId = problem._id;
    const problemData = problem.toObject();

    const [_, metadata, draft, userDoc, totalSubmissions, totalSolved, acceptedSubmission] = await Promise.all([
      attachVisibleTestCases(problemData),
      ProblemMetadata.findOne({ problem: problemId })
        .populate('similarProblems', 'title slug difficulty')
        .lean(),
      req.user ? Draft.findOne({ user: req.user._id, problem: problemId }).lean() : Promise.resolve(null),
      req.user ? User.findById(req.user._id).select('bookmarkedProblems').lean() : Promise.resolve(null),
      Submission.countDocuments({ problem: problemId }),
      Submission.countDocuments({ problem: problemId, status: 'Accepted' }),
      req.user
        ? Submission.findOne({ user: req.user._id, problem: problemId, status: 'Accepted' }).select('_id').lean()
        : Promise.resolve(null),
    ]);

    problemData.solved = !!acceptedSubmission;
    problemData.totalSubmissions = totalSubmissions;
    problemData.totalSolved = totalSolved;
    if (totalSubmissions > 0) {
      problemData.acceptanceRate = Math.round((totalSolved / totalSubmissions) * 100);
    }

    const userIdStr = req.user?._id?.toString();
    const userPreferences = {
      liked: userIdStr ? (metadata?.likedBy || []).some(id => id.toString() === userIdStr) : false,
      disliked: userIdStr ? (metadata?.dislikedBy || []).some(id => id.toString() === userIdStr) : false,
      bookmarked: userDoc?.bookmarkedProblems?.some(id => id.toString() === problemId.toString()) || false,
      likes: metadata?.likedBy?.length || 0,
      dislikes: metadata?.dislikedBy?.length || 0,
    };

    const hints = (problem.hints || []).map((hint, idx) => ({
      id: idx + 1,
      title: hint.title || `Hint ${idx + 1}`,
      content: hint.content || hint,
    }));

    res.json({
      problem: problemData,
      draft: draft || null,
      userPreferences,
      hints,
      similarProblems: metadata?.similarProblems || [],
    });
  } catch (error) {
    console.error('Get editor data error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   GET /api/problems/:id
// @desc    Get problem by ID or slug
// @access  Public / Optional Auth
router.get('/:id', optionalAuth, async (req, res) => {
  try {
    const problem = await findProblemByIdOrSlug(req.params.id, true);

    if (!problem) {
      return res.status(404).json({ message: 'Problem not found' });
    }

    const problemId = problem._id;
    const problemData = problem.toObject();

    const [_, acceptedSubmission, totalSubmissions, totalSolved] = await Promise.all([
      attachVisibleTestCases(problemData),
      req.user
        ? Submission.findOne({ user: req.user._id, problem: problemId, status: 'Accepted' }).select('_id').lean()
        : Promise.resolve(null),
      Submission.countDocuments({ problem: problemId }),
      Submission.countDocuments({ problem: problemId, status: 'Accepted' }),
    ]);

    problemData.solved = !!acceptedSubmission;
    problemData.totalSubmissions = totalSubmissions;
    problemData.totalSolved = totalSolved;
    if (totalSubmissions > 0) {
      problemData.acceptanceRate = Math.round((totalSolved / totalSubmissions) * 100);
    }

    res.json(problemData);
  } catch (error) {
    console.error('Get problem error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   POST /api/problems
// @desc    Create a new problem (admin only - simplified for now)
// @access  Private
router.post('/', protect, async (req, res) => {
  try {
    const problem = await Problem.create(req.body);
    res.status(201).json(problem);
  } catch (error) {
    console.error('Create problem error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   GET /api/problems/online-users/:problemId
// @desc    Get number of online users viewing a problem
// @access  Public
router.get('/online-users/:problemId', async (req, res) => {
  try {
    // In production, track socket.io connections
    // For now, return number of users currently viewing this problem from session/socket data
    // Default to 1 (the current user)
    const onlineCount = 1;
    
    res.json({ 
      onlineUsers: onlineCount,
      problemId: req.params.problemId
    });
  } catch (error) {
    console.error('Get online users error:', error);
    res.status(500).json({ 
      message: 'Server error',
      onlineUsers: 1
    });
  }
});

export default router;

