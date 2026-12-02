// Test-side env: run against in-memory storage so no test ever touches
// data/ghostline.db. Must be the first import of any test that reads or
// writes through the data layer.
process.env.GHOSTLINE_DB = ':memory:';
