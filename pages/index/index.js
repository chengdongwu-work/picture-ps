const app = getApp()

Page({
  data: {
    imageUrl: '',
    userInfo: null,
    tempAvatarUrl: '',
    tempNickName: ''
  },

  onShow() {
    const userInfo = app.globalData.userInfo
    if (userInfo) {
      this.setData({ userInfo })
    }
  },

  chooseImage() {
    wx.chooseImage({
      count: 1,
      sizeType: ['compressed'],
      sourceType: ['album', 'camera'],
      success: (res) => {
        const tempFilePath = res.tempFilePaths[0]
        this.setData({ imageUrl: tempFilePath })
        wx.navigateTo({
          url: `/pages/edit/edit?image=${encodeURIComponent(tempFilePath)}`
        })
      },
      fail: (err) => {
        console.error('选择图片失败:', err)
      }
    })
  },

  onChooseAvatar(e) {
    this.setData({ tempAvatarUrl: e.detail.avatarUrl })
  },

  onNicknameChange(e) {
    this.setData({ tempNickName: e.detail.value })
  },

  onConfirmLogin() {
    const { tempAvatarUrl, tempNickName } = this.data
    if (!tempAvatarUrl || !tempNickName) return

    wx.login({
      success: (loginRes) => {
        const userInfo = {
          avatarUrl: tempAvatarUrl,
          nickName: tempNickName,
          code: loginRes.code
        }
        app.globalData.userInfo = userInfo
        wx.setStorageSync('userInfo', userInfo)
        this.setData({ userInfo, tempAvatarUrl: '', tempNickName: '' })
        wx.showToast({ title: '登录成功', icon: 'success' })
      },
      fail: () => {
        wx.showToast({ title: '登录失败', icon: 'none' })
      }
    })
  },

  onLogout() {
    wx.showModal({
      title: '提示',
      content: '确定退出登录吗？',
      success: (res) => {
        if (res.confirm) {
          app.globalData.userInfo = null
          wx.removeStorageSync('userInfo')
          this.setData({ userInfo: null })
          wx.showToast({ title: '已退出', icon: 'success' })
        }
      }
    })
  }
})
