Component({
  properties: {
    description: String,
    coverUrl: String,
    contentBlocks: Array
  },

  methods: {
    previewImage(event) {
      const url = event.currentTarget.dataset.url;
      wx.previewImage({ urls: [url] });
    }
  }
});
