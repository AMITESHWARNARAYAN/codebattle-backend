import mongoose from 'mongoose';

const problemSchema = new mongoose.Schema({
  title: {
    type: String,
    required: true,
    trim: true
  },
  slug: {
    type: String,
    unique: true,
    sparse: true,
    trim: true
  },
  acceptanceRate: {
    type: Number,
    default: 0
  },
  totalSubmissions: {
    type: Number,
    default: 0
  },
  successfulSubmissions: {
    type: Number,
    default: 0
  },
  description: {
    type: String,
    required: true
  },
  difficulty: {
    type: String,
    enum: ['Easy', 'Medium', 'Hard'],
    required: true
  },
  tags: [{
    type: String,
    trim: true
  }],
  companyTags: [{
    type: String,
    trim: true
  }],
  lists: [{
    type: String,
    enum: ['Top 100 Liked', 'Blind 75', 'NeetCode 150', 'Top Interview Questions', 'Beginner Friendly'],
    trim: true
  }],
  frequency: {
    type: Number,
    default: 0,
    min: 0,
    max: 100
  },
  constraints: {
    type: String,
    default: ''
  },
  followUp: {
    type: String,
    default: ''
  },
  examples: [{
    input: String,
    output: String,
    explanation: String
  }],
  metaData: {
    name: { type: String, default: 'solve' },
    params: [{
      name: String,
      type: { type: String }
    }],
    return: {
      type: { type: String, default: 'integer' }
    }
  },
  useGitHubTestCases: {
    type: Boolean,
    default: false
  },
  isCP: {
    type: Boolean,
    default: false,
    index: true
  },
  testCasesUrl: {
    type: String,
    default: ''
  },
  testCases: [{
    input: { type: String, required: true },
    expectedOutput: { type: String, required: true },
    isHidden: { type: Boolean, default: false }
  }],
  visibleTestCases: [{
    input: { type: String, required: true },
    expectedOutput: { type: String, required: true },
    isHidden: { type: Boolean, default: false }
  }],
  hints: [{
    title: String,
    content: String
  }],
  functionSignature: {
    cpp: {
      type: String,
      default: ''
    },
    java: {
      type: String,
      default: ''
    },
    python: {
      type: String,
      default: ''
    },
    javascript: {
      type: String,
      default: ''
    }
  },
  timeLimit: {
    type: Number,
    default: 2000
  },
  category: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Category',
    default: null
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

const Problem = mongoose.model('Problem', problemSchema);

export default Problem;
